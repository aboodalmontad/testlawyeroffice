import * as React from "react";
import type { User } from "@supabase/supabase-js";
import {
  check_supabase_schema,
  fetch_data_from_supabase,
  upsert_data_to_supabase,
  FlatData,
  delete_data_from_supabase,
  isMissingRpcFunctionError,
  transform_remote_to_local,
  fetch_deletions_from_supabase,
} from "./useOnlineData";
import { get_supabase_client } from "../supabaseClient";
import {
  Client,
  Case,
  Stage,
  Session,
  AppData,
  DeletedIds,
  get_initial_deleted_ids,
  SyncDeletion,
} from "../types";
import { get_db, DOCS_FILES_STORE_NAME } from "../utils/db";
import { safe_revive_date } from "../utils/dateUtils";
import {
  canAssistantAccessOffice,
  enforceVisibilityOnFlatData,
  isAssistantProfile,
  mergeRegisteredAssistantsIntoDropdown,
  normalizePermissions,
} from "../utils/visibilityControl";
import {
  createSyncRunTracker,
  diffFlatTableForSync,
  reconcileMidSyncAppData,
  SyncRunResult,
} from "../utils/syncSessionUtils";
import {
  deduplicateStageRolloversByStageAndYear,
  extractYearFromDate,
} from "../utils/caseRolloverUtils";
import { decodeAppointmentMetadata } from "../utils/appealReminderUtils";
import {
  buildSyncedLedgerEntriesForTable,
  classifyLocalRecordSyncState,
  createEmptySyncCursor,
  CursorStorageAdapter,
  decideSyncExecutionMode,
  formatSyncDiagnosticsSummary,
  getRecordEntityId,
  globalSyncMutex,
  hasDirtyRecordsInMap,
  CLOUD_DOCUMENT_RETENTION_MS,
  DOC_DELIVERY_AUDIT_ENTITY,
  isDocumentDeliveredToAllUsers,
  isDocumentExpiredForCloud,
  isDocumentPendingCloudUpload,
  isLocalRecordDirtyAgainstLedger,
  loadSyncCursor,
  recordDocumentDeliveryReceipt,
  makeSyncedLedgerKey,
  runBoundedConcurrency,
  saveSyncCursor,
  SYNC_CONFIG,
  SyncCursorState,
  SyncCycleDiagnostics,
  SyncedRecordStamp,
  SyncExecutionMode,
  updateDeletionsCursorFromRows,
  updateTableCursorFromRows,
} from "../utils/smartSync";

export type SyncStatus =
  | "loading"
  | "syncing"
  | "synced"
  | "error"
  | "unconfigured"
  | "uninitialized";

export interface SyncLogEntry {
  id: string;
  timestamp: Date;
  type: "info" | "success" | "error" | "warning";
  message: string;
  details?: string;
}

export type DirtyRecordMap = Record<string, string[]>;

export interface ManualSyncOptions {
  force?: boolean;
  mode?: "bidirectional" | "full" | "push" | "pull";
  reason?: string;
  recordIdsByTable?: Record<string, string[]>;
  deletionHints?: SyncDeletion[];
  explicitDirtyOnly?: boolean;
}

export interface PullSyncOptions {
  hintedTables?: string[];
  recordIdsByTable?: Record<string, string[]>;
  deletionHints?: SyncDeletion[];
  immediate?: boolean;
  reason?: string;
}

interface UseSyncProps {
  user: User | null;
  effective_user_id: string | null;
  local_data: AppData;
  deleted_ids: DeletedIds;
  on_data_synced: (
    merged_data: AppData,
    options?: { preserveDirty?: boolean; isRemoteOrigin?: boolean },
  ) => Promise<void> | void;
  on_deletions_synced: (synced_deletions: Partial<DeletedIds>) => void;
  on_sync_status_change: (status: SyncStatus, error: string | null) => void;
  on_documents_uploaded?: (uploaded_doc_ids: string[]) => void;
  on_log?: (log: Omit<SyncLogEntry, "id" | "timestamp">) => void;
  excluded_doc_ids?: Set<string>;
  is_online: boolean;
  is_auth_loading: boolean;
  sync_status: SyncStatus;
  is_dirty: boolean;
  mutation_version_ref?: React.MutableRefObject<number>;
  dirty_records_ref?: React.MutableRefObject<DirtyRecordMap>;
  on_dirty_records_cleared?: (
    clearedByTable?: Record<string, string[]>,
  ) => void;
  on_sync_cycle_finished?: (wasCancelled: boolean) => void;
}

export const getSyncItemId = (item: any): any => {
  if (typeof item === "string") return item;
  return item?.id ?? item?.name;
};

const dedupeAssistantsList = (items: any[]): any[] => {
  const byName = new Map<string, any>();
  for (const item of items || []) {
    const name =
      typeof item === "string"
        ? item
        : typeof item === "object" && item !== null
          ? String(item.name || "بدون اسم")
          : "بدون اسم";
    const existing = byName.get(name);
    if (!existing) {
      byName.set(name, typeof item === "string" ? item : item);
    } else if (typeof existing === "string" && typeof item === "object" && item !== null) {
      byName.set(name, item);
    } else if (
      typeof existing === "object" &&
      existing !== null &&
      typeof item === "object" &&
      item !== null &&
      !existing.user_id &&
      item.user_id
    ) {
      byName.set(name, item);
    }
  }
  return Array.from(byName.values());
};

export const flattenAppDataForSync = (
  data: AppData,
  fallbackUserId?: string,
): FlatData => {
  const withFallbackOwner = (row: any) =>
    fallbackUserId && row && !row.user_id ? { ...row, user_id: fallbackUserId } : row;

  const cases = (data.clients || []).flatMap((c) =>
    (c.cases || []).map((cs) => withFallbackOwner({ ...cs, client_id: c.id })),
  );
  const stages = cases.flatMap((cs) =>
    (cs.stages || []).map((st) => withFallbackOwner({ ...st, case_id: cs.id })),
  );
  const stageSessions = stages.flatMap((st) =>
    (st.sessions || []).map((s) => withFallbackOwner({ ...s, stage_id: st.id })),
  );
  const seenSessionIds = new Set(stageSessions.map((s) => s.id));
  const standalone = (data.standalone_sessions || [])
    .filter((s) => s && !seenSessionIds.has(s.id))
    .map(withFallbackOwner);
  const sessions = [...stageSessions, ...standalone];
  const invoice_items = (data.invoices || []).flatMap((inv) =>
    (inv.items || []).map((item) =>
      withFallbackOwner({ ...item, invoice_id: inv.id }),
    ),
  );

  const assistants_with_user_id = (data.assistants || []).map((a) => {
    if (typeof a === "string") {
      return { name: a, user_id: fallbackUserId || undefined };
    }
    const assistant_obj =
      typeof a === "object" && a !== null ? a : { name: String(a) };
    return {
      ...assistant_obj,
      user_id: (assistant_obj as any).user_id || fallbackUserId || undefined,
    };
  });

  return {
    clients: (data.clients || []).map(({ cases, ...client }) =>
      withFallbackOwner(client),
    ),
    cases: cases.map(({ stages, ...caseItem }) => caseItem),
    stages: stages.map(({ sessions, ...stage }) => stage),
    sessions,
    admin_tasks: (data.admin_tasks || []).map(withFallbackOwner),
    appointments: (data.appointments || []).map(withFallbackOwner),
    accounting_entries: (data.accounting_entries || []).map(withFallbackOwner),
    assistants: assistants_with_user_id,
    invoices: (data.invoices || []).map(({ items, ...inv }) =>
      withFallbackOwner(inv),
    ),
    invoice_items,
    case_documents: (data.documents || []).map(withFallbackOwner),
    profiles: data.profiles || [],
    site_finances: (data.site_finances || []).map(withFallbackOwner),
    audit_logs: data.audit_logs || [],
    sync_deletions: [],
    voice_tasks: data.voice_tasks || [],
    voice_task_recipients: data.voice_task_recipients || [],
    stage_rollovers: (data.stage_rollovers || []).map(withFallbackOwner),
  };
};

export const constructAppDataFromFlat = (
  flat_data: Partial<FlatData>,
  officeOwnerId?: string | null,
  deletedAssistantNames?: Set<string> | string[] | null,
): AppData => {
  const session_map = new Map<string, Session[]>();
  (flat_data.sessions || []).forEach((s) => {
    const stage_id = s.stage_id;
    if (stage_id) {
      if (!session_map.has(stage_id)) session_map.set(stage_id, []);
      session_map.get(stage_id)!.push(s as Session);
    }
  });

  const stage_map = new Map<string, Stage[]>();
  (flat_data.stages || []).forEach((st) => {
    const stage = { ...st, sessions: session_map.get(st.id) || [] } as Stage;
    const case_id = st.case_id;
    if (case_id) {
      if (!stage_map.has(case_id)) stage_map.set(case_id, []);
      stage_map.get(case_id)!.push(stage);
    }
  });

  const case_map = new Map<string, Case[]>();
  (flat_data.cases || []).forEach((cs) => {
    const case_admin_tasks = (flat_data.admin_tasks || [])
      .filter((t: any) => t.case_id === cs.id)
      .map((t: any) => {
        let audio = t.audio_url;
        let img = t.image_url;
        let cleanTask = t.task || "";
        if (!audio && cleanTask.includes("<!--AUDIO:")) {
          const m = cleanTask.match(/<!--AUDIO:([\s\S]*?)-->/);
          if (m) audio = m[1];
        }
        if (cleanTask.includes("<!--AUDIO:")) {
          cleanTask = cleanTask.replace(/<!--AUDIO:[\s\S]*?-->/g, "").trim();
        }
        if (!img && cleanTask.includes("<!--IMG:")) {
          const m = cleanTask.match(/<!--IMG:([\s\S]*?)-->/);
          if (m) img = m[1];
        }
        if (cleanTask.includes("<!--IMG:")) {
          cleanTask = cleanTask.replace(/<!--IMG:[\s\S]*?-->/g, "").trim();
        }
        return {
          id: t.id,
          task:
            cleanTask ||
            (audio ? "مهمة صوتية" : img ? "مهمة مصورة" : "مهمة إدارية"),
          due_date: t.due_date,
          completed: Boolean(t.completed),
          importance: t.importance || "normal",
          assignee: t.assignee,
          image_url: img,
          audio_url: audio,
          updated_at: t.updated_at,
        };
      });

    const task_map = new Map<string, any>();
    (cs.tasks || []).forEach((t: any) => task_map.set(t.id, t));
    case_admin_tasks.forEach((t: any) => {
      const existing = task_map.get(t.id);
      task_map.set(
        t.id,
        existing
          ? {
              ...existing,
              ...t,
              image_url: t.image_url || existing.image_url,
              audio_url: t.audio_url || existing.audio_url,
            }
          : t,
      );
    });

    const case_item = {
      ...cs,
      stages: stage_map.get(cs.id) || [],
      tasks: Array.from(task_map.values()),
      notes: Array.isArray(cs.notes) ? cs.notes : [],
    } as Case;
    const client_id = cs.client_id;
    if (client_id) {
      if (!case_map.has(client_id)) case_map.set(client_id, []);
      case_map.get(client_id)!.push(case_item);
    }
  });

  const invoice_item_map = new Map<string, any[]>();
  (flat_data.invoice_items || []).forEach((item) => {
    const invoice_id = item.invoice_id;
    if (invoice_id) {
      if (!invoice_item_map.has(invoice_id))
        invoice_item_map.set(invoice_id, []);
      invoice_item_map.get(invoice_id)!.push(item);
    }
  });

  const builtClients = (flat_data.clients || []).map(
    (c) => ({ ...c, cases: case_map.get(c.id) || [] }) as Client,
  );
  const includedSessionIds = new Set<string>();
  builtClients.forEach((c) =>
    (c.cases || []).forEach((cs) =>
      (cs.stages || []).forEach((st) =>
        (st.sessions || []).forEach((s) => includedSessionIds.add(s.id)),
      ),
    ),
  );
  const orphanSessions = (flat_data.sessions || []).filter(
    (s: any) => s && !includedSessionIds.has(s.id),
  ) as Session[];

  return {
    clients: builtClients,
    standalone_sessions: orphanSessions.length > 0 ? orphanSessions : undefined,
    admin_tasks: (flat_data.admin_tasks || []).map((t: any) => {
      let audio = t.audio_url;
      let img = t.image_url;
      let isVoice = !!t.is_voice_task;
      let hasNoDueDate = false;
      let cleanTask = t.task || "";

      if (cleanTask.includes("<!--NO_DUE_DATE-->")) {
        hasNoDueDate = true;
        cleanTask = cleanTask.replace(/<!--NO_DUE_DATE-->/g, "").trim();
      }
      if (cleanTask.includes("<!--VOICE_TASK-->")) {
        isVoice = true;
        cleanTask = cleanTask.replace(/<!--VOICE_TASK-->/g, "").trim();
      }
      if (!audio && cleanTask.includes("<!--AUDIO:")) {
        const m = cleanTask.match(/<!--AUDIO:([\s\S]*?)-->/);
        if (m) audio = m[1];
      }
      if (cleanTask.includes("<!--AUDIO:")) {
        cleanTask = cleanTask.replace(/<!--AUDIO:[\s\S]*?-->/g, "").trim();
      }
      if (!img && cleanTask.includes("<!--IMG:")) {
        const m = cleanTask.match(/<!--IMG:([\s\S]*?)-->/);
        if (m) img = m[1];
      }
      if (cleanTask.includes("<!--IMG:")) {
        cleanTask = cleanTask.replace(/<!--IMG:[\s\S]*?-->/g, "").trim();
      }
      return {
        ...t,
        task:
          cleanTask ||
          (audio ? "مهمة صوتية" : img ? "مهمة مصورة" : "مهمة إدارية"),
        due_date: hasNoDueDate ? undefined : t.due_date,
        audio_url: audio,
        image_url: img,
        is_voice_task: isVoice || !!audio,
      };
    }) as any,
    appointments: (flat_data.appointments || []).map(
      decodeAppointmentMetadata,
    ) as any,
    accounting_entries: (flat_data.accounting_entries || []) as any,
    assistants: mergeRegisteredAssistantsIntoDropdown(
      dedupeAssistantsList(
        (flat_data.assistants || []).map((a) => {
          if (typeof a === "string") return a;
          if (typeof a === "object" && a !== null) {
            return a;
          }
          return "بدون اسم";
        }),
      ),
      flat_data.profiles,
      officeOwnerId,
      deletedAssistantNames,
    ) as any,
    invoices: (flat_data.invoices || []).map((inv) => ({
      ...inv,
      items: invoice_item_map.get(inv.id) || [],
    })) as any,
    documents: (flat_data.case_documents || []) as any,
    profiles: (flat_data.profiles || []) as any,
    site_finances: (flat_data.site_finances || []) as any,
    audit_logs: (flat_data.audit_logs || []) as any,
    voice_tasks: (flat_data.voice_tasks || []).map((vt: any) => ({ ...vt })) as any,
    voice_task_recipients: (flat_data.voice_task_recipients || []) as any,
    stage_rollovers: deduplicateStageRolloversByStageAndYear(
      (flat_data.stage_rollovers || []) as any,
    ),
  };
};

const getLastSyncKey = (uid: string | null | undefined) =>
  uid ? `last_synced_time_${uid}` : "last_synced_time_global";

const setStoredLastSyncTime = (
  uid: string | null | undefined,
  timeMs: number,
) => {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(getLastSyncKey(uid), timeMs.toString());
    }
  } catch {}
};

export const apply_deletions_to_local = (
  local_flat_data: FlatData,
  deletions: SyncDeletion[],
): FlatData => {
  if (!deletions || deletions.length === 0) return local_flat_data;

  const deletion_map = new Map<string, string>();
  const deletion_ids_set = new Set<string>();

  deletions.forEach((d) => {
    if (d.record_id) {
      deletion_ids_set.add(d.record_id);
      deletion_map.set(d.record_id, d.deleted_at);
      if (d.table_name) {
        deletion_map.set(`${d.table_name}:${d.record_id}`, d.deleted_at);
        const singular = d.table_name.endsWith("s")
          ? d.table_name.slice(0, -1)
          : d.table_name;
        deletion_map.set(`${singular}:${d.record_id}`, d.deleted_at);
      }
    }
  });

  const filter_items = (items: any[], table_name: string) => {
    return (items || []).filter((item) => {
      const id = getRecordEntityId(table_name, item);
      const key = `${table_name}:${id}`;
      if (
        deletion_ids_set.has(id) ||
        deletion_map.has(key) ||
        deletion_map.has(id)
      ) {
        return false;
      }
      return true;
    });
  };

  const filtered_clients = filter_items(local_flat_data.clients, "clients");
  const client_ids = new Set(filtered_clients.map((c) => c.id));

  const filtered_cases = filter_items(local_flat_data.cases, "cases").filter(
    (c) =>
      !deletion_map.has(`clients:${c.client_id}`) &&
      (!local_flat_data.clients.length || client_ids.has(c.client_id)),
  );
  const case_ids = new Set(filtered_cases.map((c) => c.id));

  const filtered_stages = filter_items(local_flat_data.stages, "stages").filter(
    (s) => !local_flat_data.cases.length || case_ids.has(s.case_id),
  );
  const stage_ids = new Set(filtered_stages.map((s) => s.id));

  const has_stage_hierarchy = (local_flat_data.stages || []).length > 0;
  const filtered_sessions = filter_items(
    local_flat_data.sessions,
    "sessions",
  ).filter((s) => {
    const is_stage_deleted =
      s.stage_id &&
      (deletion_ids_set.has(s.stage_id) ||
        deletion_map.has(`stages:${s.stage_id}`));
    if (is_stage_deleted) return false;
    return !has_stage_hierarchy || !s.stage_id || stage_ids.has(s.stage_id);
  });

  const filtered_invoices = filter_items(
    local_flat_data.invoices,
    "invoices",
  ).filter((i) => !local_flat_data.clients.length || client_ids.has(i.client_id));
  const invoice_ids = new Set(filtered_invoices.map((i) => i.id));

  const filtered_invoice_items = filter_items(
    local_flat_data.invoice_items,
    "invoice_items",
  ).filter((i) => !local_flat_data.invoices.length || invoice_ids.has(i.invoice_id));

  const filtered_docs = filter_items(
    local_flat_data.case_documents,
    "case_documents",
  ).filter((d) => !local_flat_data.cases.length || case_ids.has(d.case_id));

  const filtered_entries = filter_items(
    local_flat_data.accounting_entries,
    "accounting_entries",
  ).filter((e) => !e.client_id || !local_flat_data.clients.length || client_ids.has(e.client_id));

  return {
    ...local_flat_data,
    clients: filtered_clients,
    cases: filtered_cases,
    stages: filtered_stages,
    sessions: filtered_sessions,
    invoices: filtered_invoices,
    invoice_items: filtered_invoice_items,
    case_documents: filtered_docs,
    accounting_entries: filtered_entries,
    admin_tasks: filter_items(local_flat_data.admin_tasks, "admin_tasks"),
    appointments: filter_items(local_flat_data.appointments, "appointments"),
    assistants: filter_items(local_flat_data.assistants, "assistants"),
    site_finances: filter_items(local_flat_data.site_finances, "site_finances"),
    voice_tasks: filter_items(local_flat_data.voice_tasks || [], "voice_tasks"),
    voice_task_recipients: filter_items(
      local_flat_data.voice_task_recipients || [],
      "voice_task_recipients",
    ),
    stage_rollovers: filter_items(
      local_flat_data.stage_rollovers || [],
      "stage_rollovers",
    ).filter((r: any) => !has_stage_hierarchy || !r.stage_id || stage_ids.has(r.stage_id)),
    profiles: local_flat_data.profiles,
  };
};

const cleanup_local_files = async (deletions: SyncDeletion[]) => {
  if (!deletions || deletions.length === 0) return;
  const doc_deletions = deletions.filter(
    (d) => d.table_name === "case_documents",
  );
  if (doc_deletions.length === 0) return;

  try {
    const db = await get_db();
    for (const del of doc_deletions) {
      await db.delete(DOCS_FILES_STORE_NAME, del.record_id);
    }
  } catch (e) {
    console.error("Failed to cleanup local files:", e);
  }
};

/**
 * Deletes ONLY the cloud Storage files for documents that EITHER:
 *   1) are older than 30 days (`CLOUD_DOCUMENT_RETENTION_DAYS`), OR
 *   2) have been delivered to ALL eligible users of the office account
 *      (for multi-user accounts with >= 2 eligible users).
 *
 * Clears `storage_path` on their `case_documents` metadata rows.
 *
 * CRITICAL GUARANTEES:
 * - Never deletes rows from `public.case_documents` (so legacy DB delete triggers
 *   cannot insert bogus rows into `sync_deletions`).
 * - Never inserts into `public.sync_deletions`.
 * - Never touches IndexedDB or deletes local document copies on any device.
 *   Local documents can ONLY be deleted manually by an authorized user.
 */
export const cleanup_expired_cloud_documents = async (
  supabase: any,
  officeOwnerId: string,
  log?: SmartSyncEngineDeps["log"],
  options?: { targetDocIds?: string[]; excludeDocIds?: Set<string> },
): Promise<any[]> => {
  if (!supabase || !officeOwnerId) return [];

  try {
    let query = supabase
      .from("case_documents")
      .select(
        "id, case_id, user_id, name, type, size, added_at, storage_path, updated_at",
      )
      .eq("user_id", officeOwnerId)
      .neq("storage_path", "");

    if (options?.targetDocIds && options.targetDocIds.length > 0) {
      query = query.in("id", options.targetDocIds);
    }

    const { data: cloudDocs, error: fetchError } = await query;

    if (fetchError) {
      log?.(
        "warning",
        "تعذر فحص الوثائق السحابية للتنظيف.",
        fetchError.message,
      );
      return [];
    }

    const activeCloudDocs = (cloudDocs || []).filter(
      (doc: any) =>
        typeof doc?.storage_path === "string" &&
        doc.storage_path.trim().length > 0 &&
        !options?.excludeDocIds?.has(doc.id),
    );
    if (activeCloudDocs.length === 0) return [];

    const expiredCandidates: any[] = [];
    const nonExpiredDocs: any[] = [];
    for (const doc of activeCloudDocs) {
      if (isDocumentExpiredForCloud(doc)) {
        expiredCandidates.push(doc);
      } else {
        nonExpiredDocs.push(doc);
      }
    }

    const deliveredCandidates: any[] = [];
    if (nonExpiredDocs.length > 0) {
      try {
        const { data: officeProfiles } = await supabase
          .from("profiles")
          .select("id, role, lawyer_id, permissions, is_approved, is_active")
          .or(`id.eq.${officeOwnerId},lawyer_id.eq.${officeOwnerId}`);

        const eligibleSet = new Set<string>([officeOwnerId]);
        for (const prof of officeProfiles || []) {
          if (!prof?.id) continue;
          if (prof.id === officeOwnerId) {
            eligibleSet.add(prof.id);
            continue;
          }
          if (prof.lawyer_id !== officeOwnerId) continue;
          if (!isAssistantProfile(prof)) continue;
          const perms = normalizePermissions(prof.permissions, prof);
          if (
            canAssistantAccessOffice(prof, perms) &&
            perms.can_view_documents &&
            perms.can_view_cases
          ) {
            eligibleSet.add(prof.id);
          }
        }
        const eligibleUserIds = Array.from(eligibleSet);

        if (eligibleUserIds.length >= 2) {
          const nonExpiredIds = nonExpiredDocs.map((d: any) => d.id);
          const { data: deliveryRows } = await supabase
            .from("audit_logs")
            .select("entity_id, user_id")
            .eq("office_id", officeOwnerId)
            .eq("entity_type", DOC_DELIVERY_AUDIT_ENTITY)
            .in("entity_id", nonExpiredIds);

          const deliveredByDoc = new Map<string, Set<string>>();
          for (const row of deliveryRows || []) {
            const docId = String(row?.entity_id || "");
            const uid = String(row?.user_id || "");
            if (!docId || !uid) continue;
            let set = deliveredByDoc.get(docId);
            if (!set) {
              set = new Set<string>();
              deliveredByDoc.set(docId, set);
            }
            set.add(uid);
          }

          for (const doc of nonExpiredDocs) {
            if (
              isDocumentDeliveredToAllUsers(
                eligibleUserIds,
                deliveredByDoc.get(doc.id),
              )
            ) {
              deliveredCandidates.push(doc);
            }
          }
        }
      } catch (deliveryErr: any) {
        log?.(
          "warning",
          "تعذر التحقق من إيصالات تسليم الوثائق للمستخدمين.",
          deliveryErr?.message || String(deliveryErr),
        );
      }
    }

    const candidatesById = new Map<string, any>();
    for (const doc of expiredCandidates) candidatesById.set(doc.id, doc);
    for (const doc of deliveredCandidates) candidatesById.set(doc.id, doc);
    const candidates = Array.from(candidatesById.values());
    if (candidates.length === 0) return [];

    const clearedRows: any[] = [];
    const batchSize = 50;
    const nowIso = new Date().toISOString();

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
        log?.(
          "warning",
          "تعذر حذف بعض ملفات الوثائق السحابية (ستُعاد المحاولة لاحقاً).",
          storageError.message,
        );
        continue;
      }

      const { error: updateError } = await supabase
        .from("case_documents")
        .update({ storage_path: "", updated_at: nowIso })
        .eq("user_id", officeOwnerId)
        .in("id", batchIds);

      if (updateError) {
        log?.(
          "warning",
          "تم حذف الملفات السحابية لكن تعذر تحديث مسارها.",
          updateError.message,
        );
        continue;
      }

      for (const doc of batch) {
        clearedRows.push({
          ...doc,
          storage_path: "",
          updated_at: nowIso,
        });
      }
    }

    if (clearedRows.length > 0) {
      const expCount = expiredCandidates.filter((d) =>
        clearedRows.some((c) => c.id === d.id),
      ).length;
      const delCount = clearedRows.length - expCount;
      const parts: string[] = [];
      if (delCount > 0) parts.push(`${delCount} بعد التسليم لجميع المستخدمين`);
      if (expCount > 0) parts.push(`${expCount} بعد مرور 30 يوماً`);
      log?.(
        "info",
        `تم حذف ${clearedRows.length} وثيقة من السحابة (${parts.join("، ")}) مع بقاء النسخ المحلية محفوظة.`,
      );
    }

    return clearedRows;
  } catch (e: any) {
    log?.(
      "warning",
      "حدث خطأ غير متوقع أثناء تنظيف الوثائق السحابية.",
      e?.message || String(e),
    );
    return [];
  }
};

const buildDeletedIdsSets = (
  localDeletedIds: DeletedIds,
  remoteDeletions: SyncDeletion[],
) => {
  const remote_deletion_ids_set = new Set<string>();
  const remote_deletions_by_table: Record<string, Set<string>> = {
    clients: new Set(),
    cases: new Set(),
    stages: new Set(),
    sessions: new Set(),
    admin_tasks: new Set(),
    appointments: new Set(),
    accounting_entries: new Set(),
    invoices: new Set(),
    invoice_items: new Set(),
    assistants: new Set(),
    case_documents: new Set(),
    documents: new Set(),
    profiles: new Set(),
    site_finances: new Set(),
    voice_tasks: new Set(),
    voice_task_recipients: new Set(),
    stage_rollovers: new Set(),
  };

  (remoteDeletions || []).forEach((d) => {
    if (d.record_id) {
      remote_deletion_ids_set.add(d.record_id);
      const tbl = d.table_name || "";
      if (remote_deletions_by_table[tbl]) {
        remote_deletions_by_table[tbl].add(d.record_id);
      }
      if (tbl === "case_documents" || tbl === "documents") {
        remote_deletions_by_table.documents.add(d.record_id);
        remote_deletions_by_table.case_documents.add(d.record_id);
      }
    }
  });

  const deleted_ids_sets = {
    clients: new Set([
      ...(localDeletedIds.clients || []),
      ...remote_deletions_by_table.clients,
    ]),
    cases: new Set([
      ...(localDeletedIds.cases || []),
      ...remote_deletions_by_table.cases,
    ]),
    stages: new Set([
      ...(localDeletedIds.stages || []),
      ...remote_deletions_by_table.stages,
    ]),
    sessions: new Set([
      ...(localDeletedIds.sessions || []),
      ...remote_deletions_by_table.sessions,
    ]),
    admin_tasks: new Set([
      ...(localDeletedIds.admin_tasks || []),
      ...remote_deletions_by_table.admin_tasks,
    ]),
    appointments: new Set([
      ...(localDeletedIds.appointments || []),
      ...remote_deletions_by_table.appointments,
    ]),
    accounting_entries: new Set([
      ...(localDeletedIds.accounting_entries || []),
      ...remote_deletions_by_table.accounting_entries,
    ]),
    invoices: new Set([
      ...(localDeletedIds.invoices || []),
      ...remote_deletions_by_table.invoices,
    ]),
    invoice_items: new Set([
      ...(localDeletedIds.invoice_items || []),
      ...remote_deletions_by_table.invoice_items,
    ]),
    assistants: new Set([
      ...(localDeletedIds.assistants || []),
      ...remote_deletions_by_table.assistants,
    ]),
    documents: new Set([
      ...(localDeletedIds.documents || []),
      ...remote_deletions_by_table.documents,
    ]),
    case_documents: new Set([
      ...(localDeletedIds.documents || []),
      ...remote_deletions_by_table.case_documents,
    ]),
    profiles: new Set([
      ...(localDeletedIds.profiles || []),
      ...remote_deletions_by_table.profiles,
    ]),
    site_finances: new Set([
      ...(localDeletedIds.site_finances || []),
      ...remote_deletions_by_table.site_finances,
    ]),
    voice_tasks: new Set([
      ...(localDeletedIds.voice_tasks || []),
      ...remote_deletions_by_table.voice_tasks,
    ]),
    voice_task_recipients: new Set([
      ...(localDeletedIds.voice_task_recipients || []),
      ...remote_deletions_by_table.voice_task_recipients,
    ]),
    stage_rollovers: new Set([
      ...(localDeletedIds.stage_rollovers || []),
      ...remote_deletions_by_table.stage_rollovers,
    ]),
  };

  return { remote_deletion_ids_set, deleted_ids_sets };
};

export const buildNextCursorState = (params: {
  prevCursor: SyncCursorState | null;
  userId: string;
  officeOwnerId: string;
  executionMode: SyncExecutionMode;
  direction?: "bidirectional" | "push" | "pull";
  fetchedTables?: string[];
  targetedRecordTables?: Set<string>;
  remoteFlatData: Partial<FlatData>;
  mergedFlatData: Partial<FlatData>;
  upsertedFlatData?: Partial<FlatData>;
  attemptedUpserts?: Partial<FlatData>;
  remoteDeletions: SyncDeletion[];
  deletedIdsSets: Record<string, Set<string>>;
  syncedAtIso: string;
}): SyncCursorState => {
  const base =
    params.prevCursor && params.prevCursor.userId === params.userId
      ? params.prevCursor
      : createEmptySyncCursor(params.userId, params.officeOwnerId);

  const nextTables = { ...base.tables };
  const nextSyncedVersions: Record<string, SyncedRecordStamp> = {
    ...base.syncedVersions,
  };

  // Prune any deleted records from the synced versions ledger
  Object.entries(params.deletedIdsSets).forEach(([tbl, delSet]) => {
    const normalizedTbl = tbl === "documents" ? "case_documents" : tbl;
    delSet.forEach((delId) => {
      delete nextSyncedVersions[makeSyncedLedgerKey(normalizedTbl, delId)];
    });
  });

  const upsertedIdSetByTable = new Map<string, Set<string>>();
  if (params.upsertedFlatData) {
    Object.entries(params.upsertedFlatData).forEach(([tbl, arr]) => {
      const idSet = new Set<string>();
      if (Array.isArray(arr)) {
        arr.forEach((item) => {
          const id = getRecordEntityId(tbl, item);
          if (id) idSet.add(id);
        });
      }
      upsertedIdSetByTable.set(tbl, idSet);
    });
  }

  const attemptedIdSetByTable = new Map<string, Set<string>>();
  if (params.attemptedUpserts) {
    Object.entries(params.attemptedUpserts).forEach(([tbl, arr]) => {
      const idSet = new Set<string>();
      if (Array.isArray(arr)) {
        arr.forEach((item) => {
          const id = getRecordEntityId(tbl, item);
          if (id) idSet.add(id);
        });
      }
      attemptedIdSetByTable.set(tbl, idSet);
    });
  }

  const tableKeys = Object.keys(params.mergedFlatData || {}) as (keyof FlatData)[];
  for (const tbl of tableKeys) {
    if (tbl === "sync_deletions" || tbl === "audit_logs") continue;
    const remoteRows = ((params.remoteFlatData as any)[tbl] as any[]) || [];
    const upsertedRows = ((params.upsertedFlatData as any)?.[tbl] as any[]) || [];
    const combinedFreshRows = [...remoteRows, ...upsertedRows];

    const wasTableFetched =
      params.executionMode === "full" ||
      !params.fetchedTables ||
      params.fetchedTables.includes(tbl);

    const isTargetedOnly =
      params.executionMode === "incremental" &&
      Boolean(params.targetedRecordTables?.has(tbl));

    // Advance chronological table cursor ONLY on full/table-wide cursor pulls,
    // NEVER on single-record targeted Realtime fetches (avoids skipping older missed records).
    if (wasTableFetched && !isTargetedOnly) {
      nextTables[tbl] = updateTableCursorFromRows(
        nextTables[tbl],
        combinedFreshRows,
        tbl,
      );
    }

    const attemptedIds = attemptedIdSetByTable.get(tbl);
    const confirmedUpsertedIds = upsertedIdSetByTable.get(tbl);
    const remoteIds = new Set(
      remoteRows.map((r) => getRecordEntityId(tbl, r)).filter(Boolean),
    );
    const mergedRows = ((params.mergedFlatData as any)[tbl] as any[]) || [];

    const confirmedItemsForLedger = mergedRows.filter((item) => {
      const id = getRecordEntityId(tbl, item);
      if (!id) return false;
      // If item was slated for upsert, confirm server returned it before stamping as clean!
      if (attemptedIds?.has(id)) {
        return Boolean(confirmedUpsertedIds?.has(id));
      }
      // If pulled in this cycle, stamp it (unless local was kept ahead and not uploaded)
      if (remoteIds.has(id)) {
        const remoteMatch = remoteRows.find(
          (r) => getRecordEntityId(tbl, r) === id,
        );
        if (remoteMatch) {
          const lMs = safe_revive_date(item?.updated_at || 0).getTime();
          const rMs = safe_revive_date(remoteMatch?.updated_at || 0).getTime();
          if (lMs > rMs && !confirmedUpsertedIds?.has(id)) {
            return false;
          }
        }
        return true;
      }
      // Unchanged in bidirectional/push full sync -> baseline established,
      // but NEVER stamp unpushed local-only items during a pull-only cycle!
      if (params.executionMode === "full" && params.direction !== "pull") {
        return true;
      }
      return false;
    });

    const updatedLedger = buildSyncedLedgerEntriesForTable(
      tbl,
      confirmedItemsForLedger,
      nextSyncedVersions,
    );
    Object.assign(nextSyncedVersions, updatedLedger);
  }

  return {
    version: 2,
    userId: params.userId,
    officeOwnerId: params.officeOwnerId,
    fullSyncCompletedAt:
      params.executionMode === "full"
        ? params.syncedAtIso
        : base.fullSyncCompletedAt || params.syncedAtIso,
    lastSuccessfulSyncAt: params.syncedAtIso,
    tables: nextTables,
    deletions: updateDeletionsCursorFromRows(
      base.deletions,
      params.remoteDeletions || [],
    ),
    syncedVersions: nextSyncedVersions,
    failedUploadDocIds: base.failedUploadDocIds || [],
  };
};

const enforceRelationalIntegrity = (
  merged_flat_data: Partial<FlatData>,
  flat_upserts: Partial<FlatData>,
  has_accessible_stage_hierarchy: boolean,
  has_clients_scope: boolean = true,
  has_cases_scope: boolean = true,
  explicitly_deleted_case_ids?: Set<string>,
) => {
  // CRITICAL: Build valid IDs from merged_flat_data (preserved local + remote delta),
  // NOT just remote_flat_data, so incremental partial fetches keep untouched children intact.
  const valid_client_ids = new Set([
    ...((merged_flat_data.clients || []).map((c) => c.id)),
    ...((flat_upserts.clients || []).map((c) => c.id)),
  ]);

  if (has_clients_scope) {
    if (flat_upserts.cases) {
      flat_upserts.cases = flat_upserts.cases.filter((c) =>
        valid_client_ids.has(c.client_id),
      );
    }
    if (merged_flat_data.cases) {
      merged_flat_data.cases = merged_flat_data.cases.filter((c) =>
        valid_client_ids.has(c.client_id),
      );
    }
  }

  const valid_case_ids = new Set([
    ...((merged_flat_data.cases || []).map((c) => c.id)),
    ...((flat_upserts.cases || []).map((c) => c.id)),
  ]);

  if (has_cases_scope) {
    if (flat_upserts.stages) {
      flat_upserts.stages = flat_upserts.stages.filter((s) =>
        valid_case_ids.has(s.case_id),
      );
    }
    if (merged_flat_data.stages) {
      merged_flat_data.stages = merged_flat_data.stages.filter((s) =>
        valid_case_ids.has(s.case_id),
      );
    }
    if (merged_flat_data.case_documents) {
      // Never auto-drop documents from local state just because parent case metadata
      // hasn't arrived in a partial/incremental sync — only remove when the case was explicitly deleted.
      if (explicitly_deleted_case_ids && explicitly_deleted_case_ids.size > 0) {
        merged_flat_data.case_documents = merged_flat_data.case_documents.filter(
          (doc) => !explicitly_deleted_case_ids.has(doc.case_id),
        );
      }
    }
    if (flat_upserts.case_documents) {
      flat_upserts.case_documents = flat_upserts.case_documents.filter((doc) =>
        valid_case_ids.has(doc.case_id),
      );
    }
  }

  const valid_stage_ids = new Set([
    ...((merged_flat_data.stages || []).map((s) => s.id)),
    ...((flat_upserts.stages || []).map((s) => s.id)),
  ]);

  if (has_accessible_stage_hierarchy) {
    if (flat_upserts.sessions) {
      flat_upserts.sessions = flat_upserts.sessions.filter(
        (s) => !s.stage_id || valid_stage_ids.has(s.stage_id),
      );
    }
    if (merged_flat_data.sessions) {
      merged_flat_data.sessions = merged_flat_data.sessions.filter(
        (s) => !s.stage_id || valid_stage_ids.has(s.stage_id),
      );
    }
    if (flat_upserts.stage_rollovers) {
      flat_upserts.stage_rollovers = flat_upserts.stage_rollovers.filter(
        (r: any) => !r.stage_id || valid_stage_ids.has(r.stage_id),
      );
    }
    if (
      merged_flat_data.stage_rollovers &&
      (merged_flat_data.stages || []).length > 0
    ) {
      merged_flat_data.stage_rollovers =
        merged_flat_data.stage_rollovers.filter(
          (r: any) => !r.stage_id || valid_stage_ids.has(r.stage_id),
        );
    }
  }
};

export interface SmartSyncEngineDeps {
  user: User;
  effectiveUserId: string;
  localData: AppData;
  deletedIds: DeletedIds;
  excludedDocIds?: Set<string>;
  dirtyRecordsByTable?: DirtyRecordMap;
  cursorStorage?: CursorStorageAdapter | null;
  supabaseClient?: any;
  isDirty?: boolean;
  isActiveRun?: () => boolean;
  onDataSynced: (
    mergedData: AppData,
    options?: { preserveDirty?: boolean; isRemoteOrigin?: boolean },
  ) => Promise<void> | void;
  onDeletionsSynced: (syncedDeletions: Partial<DeletedIds>) => void;
  onDocumentsUploaded?: (uploadedDocIds: string[]) => void;
  onDirtyRecordsCleared?: (clearedByTable?: Record<string, string[]>) => void;
  getLatestLocalData?: () => AppData;
  getLatestDeletedIds?: () => DeletedIds;
  hasMutatedSinceStart?: () => boolean;
  skipFileUploadsAndDb?: boolean;
  log?: (type: SyncLogEntry["type"], message: string, details?: string) => void;
  setStatus?: (status: SyncStatus, error?: string | null) => void;
}

export interface SmartSyncEngineOutcome {
  result: SyncRunResult;
  partialSuccess?: boolean;
  mode: SyncExecutionMode;
  fetchedRowCount: number;
  uploadedRowCount: number;
  deletionsFetchedCount: number;
  cursor: SyncCursorState | null;
  diagnostics: SyncCycleDiagnostics;
}

export const executeSmartSyncCycle = async (
  deps: SmartSyncEngineDeps,
  options?: {
    direction?: "bidirectional" | "push" | "pull";
    forceFull?: boolean;
    hintedTables?: string[];
    recordIdsByTable?: Record<string, string[]>;
    deletionHints?: SyncDeletion[];
    explicitDirtyOnly?: boolean;
    cycleId?: number;
    reason?: string;
  },
): Promise<SmartSyncEngineOutcome> => {
  const direction = options?.direction || "bidirectional";
  const cycleId = options?.cycleId ?? 1;
  const reason =
    options?.reason ||
    (direction === "push"
      ? "رفع التعديلات المحلية"
      : direction === "pull"
        ? "جلب التحديثات السحابية"
        : options?.forceFull
          ? "مزامنة كاملة"
          : "مزامنة تفاضلية");
  const startedMs = Date.now();
  const startedAt = new Date(startedMs).toISOString();
  const isActive = deps.isActiveRun || (() => true);
  const currentUser = deps.user;
  const officeOwnerId = deps.effectiveUserId || currentUser.id;
  const supabase = deps.supabaseClient || get_supabase_client();
  if (!supabase) {
    throw new Error("Supabase client not available.");
  }

  let local_flat_data = flattenAppDataForSync(deps.localData, officeOwnerId);

  const is_local_effectively_empty =
    local_flat_data.clients.length === 0 &&
    local_flat_data.sessions.length === 0 &&
    local_flat_data.admin_tasks.length === 0 &&
    local_flat_data.appointments.length === 0 &&
    local_flat_data.accounting_entries.length === 0 &&
    local_flat_data.invoices.length === 0 &&
    local_flat_data.case_documents.length === 0 &&
    (local_flat_data.voice_tasks || []).length === 0 &&
    (local_flat_data.stage_rollovers || []).length === 0;

  const existingCursor = loadSyncCursor(
    currentUser.id,
    officeOwnerId,
    deps.cursorStorage,
  );

  const executionMode = decideSyncExecutionMode({
    cursor: existingCursor,
    forceFull: options?.forceFull,
    isLocalEffectivelyEmpty: is_local_effectively_empty,
  });

  let scannedLocalCount = 0;
  let newRecordsCount = 0;
  let modifiedRecordsCount = 0;
  let unchangedRecordsCount = 0;
  let plannedUploadCount = 0;
  let confirmedUploadedCount = 0;
  let failedUploadCount = 0;
  let fetchedRowCount = 0;
  let deletionsFetchedCount = 0;
  let confirmedDeletedCount = 0;

  const buildDiagnostics = (
    outcome: SyncCycleDiagnostics["outcome"],
  ): SyncCycleDiagnostics => {
    const finishedMs = Date.now();
    return {
      cycleId,
      reason,
      mode: executionMode,
      direction,
      startedAt,
      finishedAt: new Date(finishedMs).toISOString(),
      durationMs: Math.max(0, finishedMs - startedMs),
      scannedLocalCount,
      newRecordsCount,
      modifiedRecordsCount,
      unchangedRecordsCount,
      plannedUploadCount,
      confirmedUploadedCount,
      failedUploadCount,
      downloadedCount: fetchedRowCount,
      deletionsFetchedCount,
      confirmedDeletedCount,
      outcome,
    };
  };

  const makeOutcome = (
    result: SyncRunResult,
    cursor: SyncCursorState | null,
    partialSuccess?: boolean,
  ): SmartSyncEngineOutcome => ({
    result,
    ...(partialSuccess ? { partialSuccess: true } : {}),
    mode: executionMode,
    fetchedRowCount,
    uploadedRowCount: confirmedUploadedCount,
    deletionsFetchedCount,
    cursor,
    diagnostics: buildDiagnostics(partialSuccess ? "partial" : result),
  });

  // Upload pending documents first on push/bidirectional
  const uploaded_doc_ids: string[] = [];
  let hadDocStateChange = false;
  let docUploadFailureCount = 0;
  if (direction === "push" || direction === "bidirectional") {
    // Never filter out documents by age or creation date — eligibility depends
    // strictly on actual sync state (pending_upload, retryable error, or incomplete state).
    const pending_docs = (deps.localData.documents || []).filter((d) =>
      isDocumentPendingCloudUpload(d, deps.excludedDocIds),
    );

    if (pending_docs.length > 0 && !deps.skipFileUploadsAndDb) {
      deps.log?.("info", `جاري رفع ${pending_docs.length} وثائق...`);
      deps.setStatus?.("syncing", `جاري رفع ${pending_docs.length} وثائق...`);
      const db = await get_db();
      if (!isActive()) {
        return makeOutcome("cancelled", existingCursor);
      }

      await runBoundedConcurrency(
        pending_docs,
        SYNC_CONFIG.MAX_CONCURRENT_FILE_UPLOADS,
        async (doc) => {
          if (!isActive()) return;
          const previousState = doc.local_state;
          try {
            if (
              doc.size &&
              doc.size > SYNC_CONFIG.MAX_FILE_UPLOAD_SIZE_BYTES
            ) {
              doc.local_state = "error";
              doc.updated_at = new Date().toISOString();
              hadDocStateChange = true;
              docUploadFailureCount += 1;
              deps.log?.(
                "warning",
                `فشل رفع الوثيقة: ${doc.name}`,
                "حجم الملف يتجاوز الحد الأقصى للمزامنة السحابية (5 ميغابايت)، وتم حفظه محلياً على جهازك بنجاح.",
              );
              return;
            }

            const file = await db.get(DOCS_FILES_STORE_NAME, doc.id);
            if (!isActive()) return;
            if (file) {
              const actualFileSize =
                typeof file.size === "number" ? file.size : doc.size;
              if (
                actualFileSize &&
                actualFileSize > SYNC_CONFIG.MAX_FILE_UPLOAD_SIZE_BYTES
              ) {
                doc.local_state = "error";
                doc.updated_at = new Date().toISOString();
                hadDocStateChange = true;
                docUploadFailureCount += 1;
                deps.log?.(
                  "warning",
                  `فشل رفع الوثيقة: ${doc.name}`,
                  "حجم الملف يتجاوز الحد الأقصى للمزامنة السحابية (5 ميغابايت)، وتم حفظه محلياً على جهازك بنجاح.",
                );
                return;
              }

              const extFromName = doc.name?.includes(".")
                ? `.${doc.name.split(".").pop()}`
                : "";
              let storage_path =
                doc.storage_path?.trim() ||
                `${officeOwnerId}/${doc.case_id}/${doc.id}${extFromName}`;
              const parts = storage_path.split("/");
              const filename = parts.pop() || "";

              if (
                /[^a-zA-Z0-9._-]/.test(filename) ||
                !filename.startsWith(doc.id)
              ) {
                const extension = filename.includes(".")
                  ? filename.split(".").pop()
                  : doc.name?.includes(".")
                    ? doc.name.split(".").pop()
                    : "";
                const safe_filename = `${doc.id}${extension ? "." + extension : ""}`;
                storage_path = [...parts, safe_filename].join("/");
              }

              const storageBucket = supabase.storage.from("documents");
              const { data: upload_data, error: upload_error } =
                await storageBucket.upload(storage_path, file, {
                  upsert: true,
                });

              if (upload_error) {
                doc.local_state = "error";
                doc.updated_at = new Date().toISOString();
                hadDocStateChange = true;
                docUploadFailureCount += 1;
                deps.log?.(
                  "warning",
                  `فشل رفع الوثيقة: ${doc.name}`,
                  upload_error.message,
                );
                return;
              }

              // Verify cloud object existence before marking synced
              let cloudFileVerified = Boolean(
                upload_data?.path || storage_path,
              );
              if (
                cloudFileVerified &&
                typeof storageBucket.list === "function"
              ) {
                try {
                  const verifyParts = storage_path.split("/");
                  const verifyFile = verifyParts.pop() || "";
                  const verifyFolder = verifyParts.join("/");
                  const { data: listed, error: listError } =
                    await storageBucket.list(verifyFolder, {
                      search: verifyFile,
                      limit: 20,
                    });
                  if (!listError && Array.isArray(listed)) {
                    cloudFileVerified = listed.some(
                      (entry: any) => entry?.name === verifyFile,
                    );
                  }
                } catch {
                  // If list isn't permitted by storage RLS, rely on successful upload response
                }
              }

              if (!cloudFileVerified) {
                doc.local_state = "error";
                doc.updated_at = new Date().toISOString();
                hadDocStateChange = true;
                docUploadFailureCount += 1;
                deps.log?.(
                  "warning",
                  `تعذر التحقق من وجود الوثيقة في التخزين السحابي: ${doc.name}`,
                  "تم الاحتفاظ بالملف محلياً وستُعاد المحاولة تلقائياً.",
                );
                return;
              }

              doc.storage_path = storage_path;
              doc.local_state = "synced";
              doc.updated_at = new Date().toISOString();
              hadDocStateChange = true;
              uploaded_doc_ids.push(doc.id);
              void recordDocumentDeliveryReceipt({
                supabase,
                officeOwnerId,
                userId: currentUser.id,
                docId: doc.id,
                userName:
                  currentUser.user_metadata?.full_name || currentUser.email,
              });
            } else if (previousState === "error") {
              // Binary not in IndexedDB and state was already "error":
              // likely a failed remote download rather than a local upload.
              // Keep record intact without creating a false upload error loop.
            } else {
              doc.local_state = "error";
              doc.updated_at = new Date().toISOString();
              hadDocStateChange = true;
              docUploadFailureCount += 1;
              deps.log?.("warning", `ملف الوثيقة مفقود محلياً: ${doc.name}`);
            }
          } catch (e: any) {
            if (!isActive()) return;
            doc.local_state = "error";
            doc.updated_at = new Date().toISOString();
            hadDocStateChange = true;
            docUploadFailureCount += 1;
            deps.log?.("error", `خطأ أثناء رفع الوثيقة: ${doc.name}`, e.message);
          }
        },
        () => !isActive(),
      );

      if (!isActive()) {
        return makeOutcome("cancelled", existingCursor);
      }

      if (uploaded_doc_ids.length > 0 && deps.onDocumentsUploaded) {
        deps.onDocumentsUploaded(uploaded_doc_ids);
        deps.log?.("info", `تم رفع ${uploaded_doc_ids.length} وثائق إلى التخزين السحابي، جاري تثبيت بياناتها.`);
      }
      // Refresh local flat documents slice after in-place doc status updates
      local_flat_data = flattenAppDataForSync(deps.localData, officeOwnerId);
    }
  }

  // Determine dirty tables & per-record classification accurately (without false re-uploads)
  const dirtySetByTable = new Map<string, Set<string>>();
  const dirtyTablesSet = new Set<string>();
  const syncedVersions = existingCursor?.syncedVersions;
  const hasExplicitDirtyMap = Boolean(
    deps.dirtyRecordsByTable &&
      Object.values(deps.dirtyRecordsByTable).some(
        (ids) => Array.isArray(ids) && ids.length > 0,
      ),
  );
  const has_pending_deletions = Object.values(deps.deletedIds || {}).some(
    (arr: any) => Array.isArray(arr) && arr.length > 0,
  );

  // Event-Driven fast paths:
  // 1) Pure pull on incremental sync with zero pending local dirties skips hashing every clean row
  // 2) Explicit-dirty-only push checks ONLY the dirty tables/IDs instead of scanning 5,000+ clean rows
  const skipLocalScanForCleanPull =
    executionMode === "incremental" &&
    direction === "pull" &&
    !deps.isDirty &&
    !hasExplicitDirtyMap &&
    !has_pending_deletions &&
    uploaded_doc_ids.length === 0 &&
    !hadDocStateChange;

  const useExplicitTargetedDirtyScan =
    executionMode === "incremental" &&
    direction === "push" &&
    Boolean(options?.explicitDirtyOnly) &&
    hasExplicitDirtyMap;

  if (!skipLocalScanForCleanPull) {
    if (useExplicitTargetedDirtyScan) {
      const targetDirtyTables = new Set<string>(
        Object.keys(deps.dirtyRecordsByTable || {}).filter(
          (t) =>
            t !== "sync_deletions" &&
            t !== "audit_logs" &&
            t !== "profiles" &&
            (deps.dirtyRecordsByTable?.[t]?.length || 0) > 0,
        ),
      );
      if (uploaded_doc_ids.length > 0 || hadDocStateChange) {
        targetDirtyTables.add("case_documents");
      }

      for (const tbl of targetDirtyTables) {
        const rawExplicit = deps.dirtyRecordsByTable?.[tbl] || [];
        const explicitDirtySet = new Set<string>(rawExplicit.map(String));
        const dirtyIdsForTable = new Set<string>(explicitDirtySet);
        const items = ((local_flat_data as any)[tbl] as any[]) || [];

        for (const item of items) {
          const id = String(getRecordEntityId(tbl, item));
          if (!id) continue;
          if (!explicitDirtySet.has(id) && !(tbl === "case_documents" && uploaded_doc_ids.includes(id))) {
            continue;
          }
          scannedLocalCount += 1;
          const classification = classifyLocalRecordSyncState(
            tbl,
            item,
            syncedVersions,
            explicitDirtySet,
          );
          if (classification === "new") {
            newRecordsCount += 1;
          } else if (classification === "modified") {
            modifiedRecordsCount += 1;
          } else {
            unchangedRecordsCount += 1;
          }
          if (classification === "new" || classification === "modified") {
            dirtyIdsForTable.add(id);
          }
        }

        if (dirtyIdsForTable.size > 0) {
          dirtySetByTable.set(tbl, dirtyIdsForTable);
          dirtyTablesSet.add(tbl);
        }
      }
    } else {
      for (const tbl of Object.keys(local_flat_data) as (keyof FlatData)[]) {
        if (tbl === "sync_deletions" || tbl === "audit_logs" || tbl === "profiles") {
          continue;
        }
        const rawExplicit = deps.dirtyRecordsByTable?.[tbl] || [];
        const explicitDirtySet = new Set<string>(rawExplicit.map(String));
        const dirtyIdsForTable = new Set<string>(explicitDirtySet);
        const items = ((local_flat_data as any)[tbl] as any[]) || [];

        for (const item of items) {
          const id = String(getRecordEntityId(tbl, item));
          if (!id) continue;
          scannedLocalCount += 1;
          const classification = classifyLocalRecordSyncState(
            tbl,
            item,
            syncedVersions,
            explicitDirtySet,
          );
          if (classification === "new") {
            newRecordsCount += 1;
          } else if (classification === "modified") {
            modifiedRecordsCount += 1;
          } else {
            unchangedRecordsCount += 1;
          }
          if (
            executionMode === "incremental" &&
            (classification === "new" || classification === "modified")
          ) {
            dirtyIdsForTable.add(id);
          }
        }

        if (dirtyIdsForTable.size > 0) {
          dirtySetByTable.set(tbl, dirtyIdsForTable);
          dirtyTablesSet.add(tbl);
        }
      }
    }
  }

  if (uploaded_doc_ids.length > 0) {
    dirtyTablesSet.add("case_documents");
    const existingDocDirtySet =
      dirtySetByTable.get("case_documents") || new Set<string>();
    for (const id of uploaded_doc_ids) {
      existingDocDirtySet.add(String(id));
    }
    dirtySetByTable.set("case_documents", existingDocDirtySet);
  } else if (hadDocStateChange) {
    dirtyTablesSet.add("case_documents");
  }

  // On pure incremental push with zero local dirty items, zero pending deletions, and zero uploaded docs -> skip cleanly
  if (
    direction === "push" &&
    executionMode === "incremental" &&
    dirtyTablesSet.size === 0 &&
    !has_pending_deletions &&
    uploaded_doc_ids.length === 0 &&
    !hadDocStateChange
  ) {
    deps.setStatus?.("synced", null);
    deps.log?.(
      "info",
      "لا توجد تغييرات محلية بانتظار الرفع.",
      formatSyncDiagnosticsSummary(buildDiagnostics("skipped")),
    );
    return makeOutcome("skipped", existingCursor);
  }

  // Extract cached profile for incremental mode to skip redundant profile lookup
  const prev_local_profile = (local_flat_data.profiles || []).find(
    (p: any) => p.id === currentUser.id,
  );

  // Decide which remote tables to query (and whether targeted record IDs can narrow conflict checks or pulls)
  let tablesToFetch: string[] | undefined = undefined;
  let effectiveRecordIdsByTable: Record<string, string[]> | undefined =
    options?.recordIdsByTable;
  if (executionMode === "incremental") {
    if (direction === "push") {
      // Conflict check ONLY on dirty tables & dirty record IDs (0 extra scans on clean tables/rows)
      tablesToFetch = dirtyTablesSet.size > 0 ? Array.from(dirtyTablesSet) : [];
      if (!effectiveRecordIdsByTable && dirtySetByTable.size > 0) {
        const pushIds: Record<string, string[]> = {};
        let canTargetAllPushTables = true;
        dirtySetByTable.forEach((idSet, tbl) => {
          if (idSet.size > 0 && idSet.size <= 100) {
            pushIds[tbl] = Array.from(idSet);
          } else {
            canTargetAllPushTables = false;
          }
        });
        if (canTargetAllPushTables && Object.keys(pushIds).length > 0) {
          effectiveRecordIdsByTable = pushIds;
        }
      }
    } else {
      const hintedSet = new Set<string>(
        (options?.hintedTables || []).filter((t) => t !== "sync_deletions"),
      );
      if (effectiveRecordIdsByTable) {
        Object.entries(effectiveRecordIdsByTable).forEach(([tbl, ids]) => {
          if (tbl !== "sync_deletions" && Array.isArray(ids) && ids.length > 0) {
            hintedSet.add(tbl);
          }
        });
      }
      if (
        hintedSet.size > 0 ||
        (options?.hintedTables && options.hintedTables.length > 0) ||
        (options?.deletionHints && options.deletionHints.length > 0)
      ) {
        tablesToFetch = Array.from(hintedSet);
      }
    }
  }

  const targetedRecordTables = new Set<string>();
  if (executionMode === "incremental" && effectiveRecordIdsByTable && tablesToFetch) {
    for (const tbl of tablesToFetch) {
      const ids = effectiveRecordIdsByTable[tbl];
      if (Array.isArray(ids) && ids.length > 0 && ids.length <= 100) {
        targetedRecordTables.add(tbl);
      }
    }
  }

  // Build known office user IDs from local profiles to skip redundant profile lookups in incremental deletions fetch
  let knownOfficeUserIds: string[] | undefined = undefined;
  if (executionMode === "incremental") {
    const idSet = new Set<string>([currentUser.id, officeOwnerId]);
    (deps.localData.profiles || []).forEach((p) => {
      if (p.id === officeOwnerId || p.lawyer_id === officeOwnerId) {
        idSet.add(p.id);
      }
    });
    knownOfficeUserIds = Array.from(idSet);
  }

  deps.setStatus?.(
    "syncing",
    executionMode === "full"
      ? "جاري تهيئة النسخة المحلية الكاملة..."
      : "جاري التحقق من التحديثات التفاضلية...",
  );

  const shouldFetchTables =
    tablesToFetch === undefined || tablesToFetch.length > 0;

  const targetedDeletionRecordIds =
    executionMode === "incremental" &&
    direction === "pull" &&
    options?.deletionHints &&
    options.deletionHints.length > 0 &&
    !has_pending_deletions &&
    (!tablesToFetch || tablesToFetch.length === 0)
      ? Array.from(
          new Set(
            options.deletionHints.map((d) => d.record_id).filter(Boolean),
          ),
        )
      : undefined;

  const canApplyDirectRealtimeDeletions =
    Boolean(targetedDeletionRecordIds && targetedDeletionRecordIds.length > 0) &&
    Boolean(
      options?.deletionHints?.every(
        (d) => Boolean(d.table_name) && Boolean(d.record_id),
      ),
    );

  const shouldFetchDeletions =
    !canApplyDirectRealtimeDeletions &&
    (executionMode === "full" ||
      direction !== "pull" ||
      !options?.hintedTables ||
      options.hintedTables.length === 0 ||
      options.hintedTables.includes("sync_deletions") ||
      Boolean(options?.deletionHints && options.deletionHints.length > 0) ||
      has_pending_deletions);

  const [remote_data_raw, remote_deletions] = await Promise.all([
    shouldFetchTables
      ? fetch_data_from_supabase(officeOwnerId, {
          mode: executionMode,
          cursor: existingCursor,
          tables: tablesToFetch,
          recordIdsByTable: effectiveRecordIdsByTable,
          includeSyncDeletions: false,
          knownRequesterProfile:
            executionMode === "incremental" ? prev_local_profile : undefined,
          supabaseClient: supabase,
        })
      : Promise.resolve({} as Partial<FlatData>),
    canApplyDirectRealtimeDeletions
      ? Promise.resolve(options?.deletionHints || [])
      : shouldFetchDeletions
        ? fetch_deletions_from_supabase(officeOwnerId, {
            mode: executionMode,
            cursor: existingCursor?.deletions,
            knownOfficeUserIds,
            targetedRecordIds: targetedDeletionRecordIds,
            supabaseClient: supabase,
          })
        : Promise.resolve([] as SyncDeletion[]),
  ]);

  deletionsFetchedCount = remote_deletions.length;
  fetchedRowCount = Object.entries(remote_data_raw || {}).reduce(
    (sum, [tbl, arr]) =>
      tbl === "sync_deletions" || !Array.isArray(arr) ? sum : sum + arr.length,
    0,
  );

  if (!isActive()) {
    return makeOutcome("cancelled", existingCursor);
  }

  // Pull path aborts safely if local user modified data during fetch
  if (
    direction === "pull" &&
    (deps.hasMutatedSinceStart?.() || deps.isDirty)
  ) {
    deps.setStatus?.("synced", null);
    deps.log?.(
      "info",
      "تم تعليق تطبيق السحب السحابي لوجود تعديلات محلية قيد المعالجة.",
      formatSyncDiagnosticsSummary(buildDiagnostics("skipped")),
    );
    return makeOutcome("skipped", existingCursor);
  }

  // Cloud-only 30-day / delivered-to-all document cleanup (NEVER deletes local copies or writes sync_deletions)
  const hasLocalExpiredCloudDocs = (local_flat_data.case_documents || []).some(
    (doc: any) =>
      typeof doc?.storage_path === "string" &&
      doc.storage_path.trim().length > 0 &&
      isDocumentExpiredForCloud(doc),
  );
  let expiredCloudClearedRows: any[] = [];
  if (
    !deps.skipFileUploadsAndDb &&
    direction !== "pull" &&
    (executionMode === "full" || hasLocalExpiredCloudDocs)
  ) {
    expiredCloudClearedRows = await cleanup_expired_cloud_documents(
      supabase,
      officeOwnerId,
      deps.log,
      { excludeDocIds: new Set(uploaded_doc_ids) },
    );
    if (!isActive()) {
      return makeOutcome("cancelled", existingCursor);
    }
  }

  // Fast no-op exit on clean incremental cycle with 0 server changes, 0 deletions, and 0 dirty local records
  if (
    executionMode === "incremental" &&
    fetchedRowCount === 0 &&
    remote_deletions.length === 0 &&
    dirtyTablesSet.size === 0 &&
    !has_pending_deletions &&
    uploaded_doc_ids.length === 0 &&
    !hadDocStateChange &&
    expiredCloudClearedRows.length === 0 &&
    !deps.hasMutatedSinceStart?.()
  ) {
    const idleCursor: SyncCursorState = {
      ...(existingCursor ||
        createEmptySyncCursor(currentUser.id, officeOwnerId)),
      lastSuccessfulSyncAt: new Date().toISOString(),
    };
    saveSyncCursor(idleCursor, deps.cursorStorage);
    setStoredLastSyncTime(currentUser.id, Date.now());
    deps.dirtyRecordsByTable && deps.onDirtyRecordsCleared?.();
    deps.setStatus?.("synced", null);
    deps.log?.(
      "success",
      "تمت المزامنة بنجاح.",
      formatSyncDiagnosticsSummary(buildDiagnostics("completed")),
    );
    return makeOutcome("completed", idleCursor);
  }

  let remote_flat_data = transform_remote_to_local(remote_data_raw) as FlatData;
  if (expiredCloudClearedRows.length > 0) {
    const remoteDocsMap = new Map<string, any>(
      (remote_flat_data.case_documents || []).map((d: any) => [d.id, d]),
    );
    for (const cleared of expiredCloudClearedRows) {
      remoteDocsMap.set(cleared.id, cleared);
    }
    remote_flat_data.case_documents = Array.from(remoteDocsMap.values());
  }
  remote_flat_data = apply_deletions_to_local(
    remote_flat_data,
    remote_deletions,
  );

  // Apply remote deletions (recorded ONLY from explicit authorized manual deletions)
  // to local data and purge their cached local files.
  // Cloud expiration (> 7 days) never inserts into sync_deletions and never deletes local files.
  local_flat_data = apply_deletions_to_local(local_flat_data, remote_deletions);
  if (!deps.skipFileUploadsAndDb && remote_deletions.length > 0) {
    await cleanup_local_files(remote_deletions);
    if (!isActive()) {
      return makeOutcome("cancelled", existingCursor);
    }
  }

  // Enforce server permissions / visibility before diffing
  const fresh_profile =
    (remote_flat_data.profiles || []).find((p: any) => p.id === currentUser.id) ||
    prev_local_profile;
  const fresh_permissions = normalizePermissions(
    fresh_profile?.permissions,
    fresh_profile,
  );
  const resolved_office_owner_id =
    fresh_profile?.lawyer_id || officeOwnerId || currentUser.id;

  // If an assistant's permissions or office assignment changed during incremental mode,
  // re-run once in full mode so newly unlocked records older than the previous cursor aren't missed.
  if (
    executionMode === "incremental" &&
    !options?.forceFull &&
    prev_local_profile &&
    fresh_profile &&
    isAssistantProfile(fresh_profile)
  ) {
    const prevPermsStr = JSON.stringify(
      normalizePermissions(prev_local_profile.permissions, prev_local_profile),
    );
    const freshPermsStr = JSON.stringify(fresh_permissions);
    if (
      prevPermsStr !== freshPermsStr ||
      prev_local_profile.lawyer_id !== fresh_profile.lawyer_id ||
      prev_local_profile.is_approved !== fresh_profile.is_approved
    ) {
      return executeSmartSyncCycle(deps, {
        ...options,
        forceFull: true,
        hintedTables: undefined,
      });
    }
  }

  if (isAssistantProfile(fresh_profile)) {
    if (!canAssistantAccessOffice(fresh_profile, fresh_permissions)) {
      if (!isActive()) {
        return makeOutcome("cancelled", existingCursor);
      }
      const lockedData = constructAppDataFromFlat(
        { profiles: fresh_profile ? [fresh_profile] : [] },
        resolved_office_owner_id,
      );
      await Promise.resolve(deps.onDataSynced(lockedData, { isRemoteOrigin: true }));
      deps.setStatus?.("synced", null);
      deps.log?.(
        "success",
        "تمت المزامنة بنجاح.",
        formatSyncDiagnosticsSummary(buildDiagnostics("completed")),
      );
      return makeOutcome("completed", existingCursor);
    }
    remote_flat_data = enforceVisibilityOnFlatData(
      remote_flat_data,
      fresh_permissions,
      fresh_profile,
      resolved_office_owner_id,
    );
    local_flat_data = enforceVisibilityOnFlatData(
      local_flat_data,
      fresh_permissions,
      fresh_profile,
      resolved_office_owner_id,
    );
  }

  const is_remote_effectively_empty =
    !remote_data_raw ||
    Object.values(remote_data_raw).every((arr: any) => !arr || arr.length === 0);

  // Initial empty restore shortcut (only on full sync when local DB is completely empty)
  if (
    executionMode === "full" &&
    is_local_effectively_empty &&
    !is_remote_effectively_empty &&
    !has_pending_deletions &&
    !deps.hasMutatedSinceStart?.()
  ) {
    if (!isActive()) {
      return makeOutcome("cancelled", existingCursor);
    }
    deps.log?.("info", "البيانات المحلية فارغة، جاري استعادة البيانات من السحابة...");
    const { deleted_ids_sets } = buildDeletedIdsSets(
      deps.deletedIds,
      remote_deletions,
    );
    const fresh_data = constructAppDataFromFlat(
      remote_flat_data,
      resolved_office_owner_id,
      deleted_ids_sets.assistants,
    );
    await Promise.resolve(deps.onDataSynced(fresh_data, { isRemoteOrigin: true }));
    if (!isActive()) {
      return makeOutcome("cancelled", existingCursor);
    }
    const syncedAtIso = new Date().toISOString();
    const restoredFlat = flattenAppDataForSync(
      fresh_data,
      resolved_office_owner_id,
    );
    const restoredCursor = buildNextCursorState({
      prevCursor: existingCursor,
      userId: currentUser.id,
      officeOwnerId: resolved_office_owner_id,
      executionMode: "full",
      direction,
      remoteFlatData: remote_flat_data,
      mergedFlatData: restoredFlat,
      remoteDeletions: remote_deletions,
      deletedIdsSets: deleted_ids_sets as any,
      syncedAtIso,
    });
    saveSyncCursor(restoredCursor, deps.cursorStorage);
    setStoredLastSyncTime(currentUser.id, Date.now());
    deps.onDirtyRecordsCleared?.();
    deps.setStatus?.("synced", null);
    deps.log?.(
      "success",
      "تمت استعادة البيانات ومزامنتها بنجاح.",
      formatSyncDiagnosticsSummary(buildDiagnostics("completed")),
    );
    return makeOutcome("completed", restoredCursor);
  }

  const { remote_deletion_ids_set, deleted_ids_sets } = buildDeletedIdsSets(
    deps.deletedIds,
    remote_deletions,
  );

  const flat_upserts: Partial<FlatData> = {};
  const merged_flat_data: Partial<FlatData> = {};

  for (const key of Object.keys(local_flat_data) as (keyof FlatData)[]) {
    if (key === "sync_deletions" || key === "audit_logs") {
      (merged_flat_data as any)[key] = (local_flat_data as any)[key] || [];
      (flat_upserts as any)[key] = [];
      continue;
    }
    const local_items = ((local_flat_data as any)[key] as any[]) || [];
    const remote_items = ((remote_flat_data as any)[key] as any[]) || [];

    // Profiles are server-authoritative (identity, role, subscription, office approval):
    // Always pull/merge authoritative server profiles into local cache, never bulk-upsert back.
    if (key === "profiles") {
      const profileMap = new Map<string, any>();
      const useFullRemoteSnapshot =
        executionMode === "full" && remote_items.length > 0;
      if (!useFullRemoteSnapshot) {
        for (const lp of local_items) {
          const pid = String(lp?.id || "");
          if (
            pid &&
            !deleted_ids_sets.profiles.has(pid) &&
            !remote_deletion_ids_set.has(pid)
          ) {
            profileMap.set(pid, lp);
          }
        }
      }
      for (const rp of remote_items) {
        const pid = String(rp?.id || "");
        if (
          pid &&
          !deleted_ids_sets.profiles.has(pid) &&
          !remote_deletion_ids_set.has(pid)
        ) {
          profileMap.set(pid, rp);
        }
      }
      (merged_flat_data as any).profiles = Array.from(profileMap.values());
      (flat_upserts as any).profiles = [];
      continue;
    }
    const deleted_set =
      (deleted_ids_sets as any)[key] ||
      (key === "case_documents" ? deleted_ids_sets.documents : undefined);

    if (
      executionMode === "incremental" &&
      remote_items.length === 0 &&
      remote_deletions.length === 0 &&
      !has_pending_deletions &&
      !dirtySetByTable.has(key) &&
      !(key === "case_documents" && (uploaded_doc_ids.length > 0 || hadDocStateChange)) &&
      (!deleted_set || deleted_set.size === 0)
    ) {
      (flat_upserts as any)[key] = [];
      (merged_flat_data as any)[key] = local_items;
      continue;
    }

    const { itemsToUpsert: items_to_upsert, mergedItems } =
      diffFlatTableForSync({
        key,
        localItems: local_items,
        remoteItems: remote_items,
        deletedIdsSet: deleted_set,
        parentDeletedCheck: (local_item: any) => {
          if (
            key === "cases" &&
            deleted_ids_sets.clients.has(local_item.client_id)
          )
            return true;
          if (
            key === "stages" &&
            deleted_ids_sets.cases.has(local_item.case_id)
          )
            return true;
          if (
            key === "sessions" &&
            deleted_ids_sets.stages.has(local_item.stage_id)
          )
            return true;
          if (
            key === "invoice_items" &&
            deleted_ids_sets.invoices.has(local_item.invoice_id)
          )
            return true;
          if (
            key === "case_documents" &&
            deleted_ids_sets.cases.has(local_item.case_id)
          )
            return true;
          return false;
        },
        remoteDeletionIdsSet: remote_deletion_ids_set,
        uploadedDocIds: uploaded_doc_ids,
        excludedDocIdsSet: deps.excludedDocIds,
        getItemId: getSyncItemId,
        syncMode: executionMode,
        syncedVersions: existingCursor?.syncedVersions,
        dirtyIdsSet: dirtySetByTable.get(key),
      });

    // In pull mode, keep local delta untouched without pushing until push/bidirectional runs
    const upsertsForDirection =
      direction === "pull" ? [] : items_to_upsert;

    (flat_upserts as any)[key] = upsertsForDirection;
    (merged_flat_data as any)[key] = mergedItems;
  }

  // Enforce 1 rollover per (stage_id, new_year) during multi-device sync merge:
  // If remote already has a rollover for (stage_id, new_year), keep remote as authoritative
  // and prevent duplicate offline rollover upserts or mismatched stage/session numbers.
  if (
    Array.isArray(merged_flat_data.stage_rollovers) &&
    merged_flat_data.stage_rollovers.length > 0
  ) {
    const remoteRollovers = (remote_flat_data.stage_rollovers || []) as any[];
    const remoteRolloverIds = new Set<string>(
      remoteRollovers.map((r) => String(r.id)).filter(Boolean),
    );
    const remoteKeyToWinner = new Map<string, any>();
    for (const rr of remoteRollovers) {
      if (rr?.stage_id && rr?.new_year !== undefined) {
        remoteKeyToWinner.set(`${rr.stage_id}::${Number(rr.new_year)}`, rr);
      }
    }

    const overriddenStageYears = new Map<string, any>();
    for (const lr of (flat_upserts.stage_rollovers || []) as any[]) {
      if (!lr?.stage_id || lr?.new_year === undefined) continue;
      const key = `${lr.stage_id}::${Number(lr.new_year)}`;
      const remoteWinner = remoteKeyToWinner.get(key);
      if (remoteWinner && remoteWinner.id !== lr.id) {
        overriddenStageYears.set(key, remoteWinner);
      }
    }

    const dedupedRollovers = deduplicateStageRolloversByStageAndYear(
      merged_flat_data.stage_rollovers as any,
      remoteRolloverIds,
    );
    merged_flat_data.stage_rollovers = dedupedRollovers;
    const winningIds = new Set(dedupedRollovers.map((r) => r.id));
    if (Array.isArray(flat_upserts.stage_rollovers)) {
      flat_upserts.stage_rollovers = flat_upserts.stage_rollovers.filter(
        (r: any) =>
          winningIds.has(r.id) &&
          !remoteKeyToWinner.has(`${r.stage_id}::${Number(r.new_year)}`),
      );
    }

    if (overriddenStageYears.size > 0) {
      const winnerByStageLatest = new Map<string, any>();
      for (const w of overriddenStageYears.values()) {
        const cur = winnerByStageLatest.get(w.stage_id);
        if (!cur || Number(w.new_year) >= Number(cur.new_year)) {
          winnerByStageLatest.set(w.stage_id, w);
        }
      }
      if (Array.isArray(merged_flat_data.stages)) {
        merged_flat_data.stages = merged_flat_data.stages.map((st: any) => {
          const w = winnerByStageLatest.get(st.id);
          if (!w) return st;
          return {
            ...st,
            case_number: w.new_case_number,
            base_year: Number(w.new_year),
          };
        });
      }
      if (Array.isArray(flat_upserts.stages)) {
        flat_upserts.stages = flat_upserts.stages.filter(
          (st: any) => !winnerByStageLatest.has(st.id),
        );
      }
      if (Array.isArray(merged_flat_data.sessions)) {
        merged_flat_data.sessions = merged_flat_data.sessions.map((se: any) => {
          if (!se.stage_id) return se;
          const sYear = extractYearFromDate(se.date);
          if (sYear === null) return se;
          const w = overriddenStageYears.get(`${se.stage_id}::${sYear}`);
          if (!w) return se;
          return {
            ...se,
            case_number: w.new_case_number,
            case_year: Number(w.new_year),
          };
        });
      }
      if (Array.isArray(flat_upserts.sessions)) {
        flat_upserts.sessions = flat_upserts.sessions.filter((se: any) => {
          if (!se.stage_id) return true;
          const sYear = extractYearFromDate(se.date);
          if (sYear === null) return true;
          return !overriddenStageYears.has(`${se.stage_id}::${sYear}`);
        });
      }
    }
  }

  const has_accessible_stage_hierarchy =
    !isAssistantProfile(fresh_profile) ||
    (fresh_permissions.can_view_clients && fresh_permissions.can_view_cases);
  const has_clients_scope =
    !isAssistantProfile(fresh_profile) || fresh_permissions.can_view_clients;
  const has_cases_scope =
    !isAssistantProfile(fresh_profile) || fresh_permissions.can_view_cases;

  enforceRelationalIntegrity(
    merged_flat_data,
    flat_upserts,
    has_accessible_stage_hierarchy,
    has_clients_scope,
    has_cases_scope,
    deleted_ids_sets.cases,
  );

  // Recount total_upserts after relational filtering
  const total_upserts = Object.values(flat_upserts).reduce(
    (acc, arr) => acc + (Array.isArray(arr) ? arr.length : 0),
    0,
  );
  plannedUploadCount = total_upserts;

  let successful_deletions = get_initial_deleted_ids();
  let storageDeleteFailed = false;
  if (!isActive()) {
    return makeOutcome("cancelled", existingCursor);
  }

  if (direction !== "pull") {
    if (
      !deps.skipFileUploadsAndDb &&
      deps.deletedIds.document_paths &&
      deps.deletedIds.document_paths.length > 0
    ) {
      deps.log?.("info", "جاري حذف الملفات من السحابة...");
      deps.setStatus?.("syncing", "جاري حذف الملفات من السحابة...");
      const { error: storage_error } = await supabase.storage
        .from("documents")
        .remove(deps.deletedIds.document_paths);
      if (!isActive()) {
        return makeOutcome("cancelled", existingCursor);
      }
      if (!storage_error) {
        successful_deletions.document_paths = deps.deletedIds.document_paths;
        deps.log?.(
          "info",
          `تم حذف ${deps.deletedIds.document_paths.length} ملفات من التخزين السحابي.`,
        );
      } else {
        storageDeleteFailed = true;
        deps.log?.("error", "فشل حذف الملفات من السحابة.", storage_error.message);
      }
    }

    const flat_deletes: Partial<FlatData> = {
      clients: (deps.deletedIds.clients || []).map((id) => ({ id })) as any,
      cases: (deps.deletedIds.cases || []).map((id) => ({ id })) as any,
      stages: (deps.deletedIds.stages || []).map((id) => ({ id })) as any,
      sessions: (deps.deletedIds.sessions || []).map((id) => ({ id })) as any,
      admin_tasks: (deps.deletedIds.admin_tasks || []).map((id) => ({
        id,
      })) as any,
      appointments: (deps.deletedIds.appointments || []).map((id) => ({
        id,
      })) as any,
      accounting_entries: (deps.deletedIds.accounting_entries || []).map(
        (id) => ({ id }),
      ) as any,
      assistants: (deps.deletedIds.assistants || []).map((name) => ({ name })),
      invoices: (deps.deletedIds.invoices || []).map((id) => ({ id })) as any,
      invoice_items: (deps.deletedIds.invoice_items || []).map((id) => ({
        id,
      })) as any,
      case_documents: (deps.deletedIds.documents || []).map((id) => ({
        id,
      })) as any,
      site_finances: (deps.deletedIds.site_finances || []).map((id) => ({
        id,
      })) as any,
      stage_rollovers: (deps.deletedIds.stage_rollovers || []).map((id) => ({
        id,
      })) as any,
    };

    const total_deletes = Object.values(flat_deletes).reduce(
      (acc, arr) => acc + (arr?.length || 0),
      0,
    );

    if (total_deletes > 0) {
      if (!isActive()) {
        return makeOutcome("cancelled", existingCursor);
      }
      deps.log?.("info", `جاري حذف ${total_deletes} سجلات من السحابة...`);
      deps.setStatus?.("syncing", "جاري حذف البيانات من السحابة...");

      const mapConfirmedDeletions = (
        confirmedByTable: Partial<Record<keyof FlatData, string[]>>,
      ): Partial<DeletedIds> => {
        const mapped: Partial<DeletedIds> = {};
        if (confirmedByTable.clients?.length) mapped.clients = confirmedByTable.clients;
        if (confirmedByTable.cases?.length) mapped.cases = confirmedByTable.cases;
        if (confirmedByTable.stages?.length) mapped.stages = confirmedByTable.stages;
        if (confirmedByTable.sessions?.length) mapped.sessions = confirmedByTable.sessions;
        if (confirmedByTable.admin_tasks?.length) mapped.admin_tasks = confirmedByTable.admin_tasks;
        if (confirmedByTable.appointments?.length) mapped.appointments = confirmedByTable.appointments;
        if (confirmedByTable.accounting_entries?.length) mapped.accounting_entries = confirmedByTable.accounting_entries;
        if (confirmedByTable.assistants?.length) mapped.assistants = confirmedByTable.assistants;
        if (confirmedByTable.invoices?.length) mapped.invoices = confirmedByTable.invoices;
        if (confirmedByTable.invoice_items?.length) mapped.invoice_items = confirmedByTable.invoice_items;
        if (confirmedByTable.case_documents?.length) mapped.documents = confirmedByTable.case_documents;
        if (confirmedByTable.site_finances?.length) mapped.site_finances = confirmedByTable.site_finances;
        if (confirmedByTable.voice_tasks?.length) mapped.voice_tasks = confirmedByTable.voice_tasks;
        if (confirmedByTable.voice_task_recipients?.length) {
          mapped.voice_task_recipients = confirmedByTable.voice_task_recipients;
        }
        if (confirmedByTable.stage_rollovers?.length) {
          mapped.stage_rollovers = confirmedByTable.stage_rollovers;
        }
        return mapped;
      };

      let deleteResult;
      try {
        deleteResult = await delete_data_from_supabase(
          flat_deletes,
          currentUser,
          resolved_office_owner_id,
          { supabaseClient: supabase, knownRequesterProfile: fresh_profile },
        );
      } catch (delErr: any) {
        const partialConfirmed = delErr?.partialResult?.confirmedByTable;
        if (partialConfirmed && Object.keys(partialConfirmed).length > 0) {
          deps.onDeletionsSynced({
            ...(successful_deletions.document_paths?.length
              ? { document_paths: successful_deletions.document_paths }
              : {}),
            ...mapConfirmedDeletions(partialConfirmed),
          });
        } else if (successful_deletions.document_paths?.length) {
          deps.onDeletionsSynced({
            document_paths: successful_deletions.document_paths,
          });
        }
        throw delErr;
      }

      if (!isActive()) {
        return makeOutcome("cancelled", existingCursor);
      }

      const confirmedMapped = mapConfirmedDeletions(
        deleteResult.confirmedByTable || {},
      );
      successful_deletions = {
        ...successful_deletions,
        ...confirmedMapped,
      };
      confirmedDeletedCount = (
        Object.values(deleteResult.confirmedByTable || {}) as unknown[]
      ).reduce<number>(
        (sum, arr) => sum + (Array.isArray(arr) ? arr.length : 0),
        0,
      );
      deps.log?.("info", `تم تأكيد حذف ${confirmedDeletedCount} سجلات على السحابة.`);
    }
  }

  let upserted_flat_data: Partial<FlatData> = {};
  let partialUpsertError: any = null;

  if (total_upserts > 0 && direction !== "pull") {
    if (!isActive()) {
      return makeOutcome("cancelled", existingCursor);
    }
    deps.log?.("info", `جاري رفع ${total_upserts} سجلات إلى السحابة...`);
    deps.setStatus?.("syncing", "جاري رفع البيانات إلى السحابة...");

    let upserted_data_raw: Partial<Record<keyof FlatData, any[]>> = {};
    try {
      upserted_data_raw = await upsert_data_to_supabase(
        flat_upserts as FlatData,
        currentUser,
        resolved_office_owner_id,
        { supabaseClient: supabase, knownRequesterProfile: fresh_profile },
      );
    } catch (upsertErr: any) {
      if (upsertErr?.partialResults) {
        upserted_data_raw = upsertErr.partialResults;
        partialUpsertError = upsertErr;
      } else {
        throw upsertErr;
      }
    }

    if (!isActive()) {
      return makeOutcome("cancelled", existingCursor);
    }

    upserted_flat_data = transform_remote_to_local(upserted_data_raw);
    const upserted_data_map = new Map<string, any>();
    Object.entries(upserted_flat_data).forEach(([tbl, arr]) => {
      if (Array.isArray(arr)) {
        confirmedUploadedCount += arr.length;
        arr.forEach((item) =>
          upserted_data_map.set(`${tbl}:${getSyncItemId(item)}`, item),
        );
      }
    });

    // If all attempted uploads failed with 0 confirmed records, treat as hard error (preserves error handling & retries)
    if (partialUpsertError && confirmedUploadedCount === 0) {
      throw partialUpsertError;
    }

    for (const key of Object.keys(merged_flat_data) as (keyof FlatData)[]) {
      const merged_items = (merged_flat_data as any)[key];
      if (Array.isArray(merged_items)) {
        (merged_flat_data as any)[key] = merged_items.map((item: any) => {
          const returned = upserted_data_map.get(
            `${key}:${getSyncItemId(item)}`,
          );
          if (!returned) return item;
          return {
            ...item,
            ...returned,
            image_url: returned.image_url || item.image_url,
            audio_url: returned.audio_url || item.audio_url,
            tasks: returned.tasks || item.tasks,
            notes: returned.notes || item.notes,
          };
        });
      }
    }
    deps.log?.(
      "info",
      `تم استلام تأكيد الخادم لرفع ${confirmedUploadedCount} من أصل ${total_upserts} سجلات.`,
    );
  }

  if (!isActive()) {
    return makeOutcome("cancelled", existingCursor);
  }

  // Count any unconfirmed/failed records explicitly
  const unconfirmedUpsertCount = (
    Object.keys(flat_upserts) as (keyof FlatData)[]
  ).reduce((sum, tbl) => {
    const attempted = ((flat_upserts as any)[tbl] as any[]) || [];
    if (attempted.length === 0) return sum;
    const confirmed = new Set(
      (((upserted_flat_data as any)[tbl] as any[]) || []).map((i) =>
        getSyncItemId(i),
      ),
    );
    return (
      sum + attempted.filter((a) => !confirmed.has(getSyncItemId(a))).length
    );
  }, 0);

  failedUploadCount = unconfirmedUpsertCount + docUploadFailureCount;
  const has_unconfirmed_upserts = unconfirmedUpsertCount > 0;

  const sanitized_merged_flat = isAssistantProfile(fresh_profile)
    ? enforceVisibilityOnFlatData(
        merged_flat_data as FlatData,
        fresh_permissions,
        fresh_profile,
        resolved_office_owner_id,
      )
    : (merged_flat_data as FlatData);

  const final_merged_data = constructAppDataFromFlat(
    sanitized_merged_flat,
    resolved_office_owner_id,
    deleted_ids_sets.assistants,
  );

  const has_mid_sync_mutations = deps.hasMutatedSinceStart
    ? deps.hasMutatedSinceStart()
    : false;

  const data_to_commit =
    has_mid_sync_mutations && deps.getLatestLocalData && deps.getLatestDeletedIds
      ? reconcileMidSyncAppData(
          final_merged_data,
          deps.getLatestLocalData(),
          deps.getLatestDeletedIds(),
        )
      : final_merged_data;

  const hasPendingPullDirtyItems =
    direction === "pull" &&
    (Object.keys(merged_flat_data) as (keyof FlatData)[]).some((tbl) => {
      if (tbl === "sync_deletions" || tbl === "audit_logs" || tbl === "profiles") {
        return false;
      }
      const remoteMap = new Map<any, any>(
        (((remote_flat_data as any)[tbl] as any[]) || []).map((r) => [
          getSyncItemId(r),
          r,
        ]),
      );
      return (((local_flat_data as any)[tbl] as any[]) || []).some((l) => {
        const id = getSyncItemId(l);
        if (
          (deleted_ids_sets as any)[tbl]?.has(id) ||
          remote_deletion_ids_set.has(id)
        ) {
          return false;
        }
        const r = remoteMap.get(id);
        if (!r) {
          return (
            executionMode === "full" ||
            isLocalRecordDirtyAgainstLedger(
              tbl,
              l,
              existingCursor?.syncedVersions,
            )
          );
        }
        return (
          safe_revive_date(l.updated_at || 0).getTime() >
          safe_revive_date(r.updated_at || 0).getTime()
        );
      });
    });

  const preserveDirtyOnCommit =
    has_mid_sync_mutations ||
    has_unconfirmed_upserts ||
    docUploadFailureCount > 0 ||
    Boolean(partialUpsertError) ||
    hasPendingPullDirtyItems;

  if (!isActive()) {
    return makeOutcome("cancelled", existingCursor);
  }

  // COMMIT ORDER RULE (STRICT):
  // 1) Persist merged data into IndexedDB + state and AWAIT completion FIRST
  await Promise.resolve(
    deps.onDataSynced(data_to_commit, {
      preserveDirty: preserveDirtyOnCommit,
      isRemoteOrigin: true,
    }),
  );

  if (!isActive()) {
    return makeOutcome("cancelled", existingCursor);
  }

  // 2) Safely update & persist SyncCursorState (stamping ONLY server-confirmed / clean remote rows)
  const syncedAtIso = new Date().toISOString();
  const committedFlatForLedger = flattenAppDataForSync(
    final_merged_data,
    resolved_office_owner_id,
  );
  const nextCursor = buildNextCursorState({
    prevCursor: existingCursor,
    userId: currentUser.id,
    officeOwnerId: resolved_office_owner_id,
    executionMode,
    direction,
    fetchedTables: tablesToFetch,
    targetedRecordTables,
    remoteFlatData: remote_flat_data,
    mergedFlatData: committedFlatForLedger,
    upsertedFlatData: upserted_flat_data,
    attemptedUpserts: flat_upserts,
    remoteDeletions: remote_deletions,
    deletedIdsSets: deleted_ids_sets as any,
    syncedAtIso,
  });

  saveSyncCursor(nextCursor, deps.cursorStorage);
  setStoredLastSyncTime(currentUser.id, Date.now());
  deps.onDeletionsSynced(successful_deletions);

  // 3) Clear dirty markers ONLY for confirmed items (keep unconfirmed/failed items dirty for retry)
  if (!preserveDirtyOnCommit) {
    deps.onDirtyRecordsCleared?.();
  } else if (confirmedUploadedCount > 0) {
    const cleared: Record<string, string[]> = {};
    Object.entries(upserted_flat_data).forEach(([tbl, arr]) => {
      if (Array.isArray(arr) && arr.length > 0) {
        cleared[tbl] = arr.map((item) => String(getSyncItemId(item)));
      }
    });
    deps.onDirtyRecordsCleared?.(cleared);
  }

  // 4) Final accurate status & final log message ONLY after all operations complete
  const hadPartialFailure =
    has_unconfirmed_upserts ||
    docUploadFailureCount > 0 ||
    Boolean(partialUpsertError) ||
    storageDeleteFailed;

  if (hadPartialFailure) {
    const partialReason =
      partialUpsertError?.message ||
      (storageDeleteFailed
        ? "تعذر حذف بعض الملفات من التخزين السحابي."
        : `تعذر تأكيد رفع ${failedUploadCount} من أصل ${total_upserts || failedUploadCount} عناصر (تم حفظ ${confirmedUploadedCount} بنجاح وسيُعاد محاولة الباقي).`);
    const diag = buildDiagnostics("partial");
    deps.setStatus?.("error", partialReason);
    deps.log?.("warning", partialReason, formatSyncDiagnosticsSummary(diag));
    return makeOutcome("error", nextCursor, true);
  }

  if (direction === "pull" && (preserveDirtyOnCommit || dirtyTablesSet.size > 0 || has_pending_deletions)) {
    const diag = buildDiagnostics("completed");
    deps.setStatus?.("synced", null);
    deps.log?.(
      "info",
      "تم جلب التحديثات السحابية وحفظها محلياً، وتوجد تعديلات محلية بانتظار الرفع.",
      formatSyncDiagnosticsSummary(diag),
    );
    return makeOutcome("completed", nextCursor);
  }

  const diag = buildDiagnostics("completed");
  deps.setStatus?.("synced", null);
  deps.log?.("success", "تمت المزامنة بنجاح.", formatSyncDiagnosticsSummary(diag));

  return makeOutcome("completed", nextCursor);
};

export const use_sync = ({
  user,
  effective_user_id,
  local_data,
  deleted_ids,
  on_data_synced,
  on_deletions_synced,
  on_sync_status_change,
  on_documents_uploaded,
  on_log,
  excluded_doc_ids,
  is_online,
  is_auth_loading,
  sync_status,
  is_dirty,
  mutation_version_ref,
  dirty_records_ref,
  on_dirty_records_cleared,
  on_sync_cycle_finished,
}: UseSyncProps) => {
  const user_ref = React.useRef(user);
  const effective_user_id_ref = React.useRef(effective_user_id);
  const local_data_ref = React.useRef(local_data);
  const deleted_ids_ref = React.useRef(deleted_ids);
  const excluded_doc_ids_ref = React.useRef(excluded_doc_ids);
  const sync_status_ref = React.useRef(sync_status);
  const is_dirty_ref = React.useRef(is_dirty);
  const sync_tracker_ref = React.useRef(createSyncRunTracker());
  const sync_cycle_counter_ref = React.useRef<number>(0);
  const fetch_timeout_ref = React.useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const schema_verified_user_ref = React.useRef<string | null>(null);
  const pending_followup_ref = React.useRef<{
    requested: boolean;
    mode: "bidirectional" | "full" | "push" | "pull";
    force: boolean;
    explicitDirtyOnly: boolean;
    hintedTables: Set<string>;
    recordIdsByTable: Record<string, Set<string>>;
    deletionHints: Map<string, SyncDeletion>;
    reasons: Set<string>;
  }>({
    requested: false,
    mode: "pull",
    force: false,
    explicitDirtyOnly: false,
    hintedTables: new Set(),
    recordIdsByTable: {},
    deletionHints: new Map(),
    reasons: new Set(),
  });

  const on_data_synced_ref = React.useRef(on_data_synced);
  const on_deletions_synced_ref = React.useRef(on_deletions_synced);
  const on_sync_status_change_ref = React.useRef(on_sync_status_change);
  const on_documents_uploaded_ref = React.useRef(on_documents_uploaded);
  const on_log_ref = React.useRef(on_log);
  const on_dirty_records_cleared_ref = React.useRef(on_dirty_records_cleared);
  const on_sync_cycle_finished_ref = React.useRef(on_sync_cycle_finished);

  user_ref.current = user;
  effective_user_id_ref.current = effective_user_id;
  local_data_ref.current = local_data;
  deleted_ids_ref.current = deleted_ids;
  excluded_doc_ids_ref.current = excluded_doc_ids;
  sync_status_ref.current = sync_status;
  is_dirty_ref.current = is_dirty;
  on_data_synced_ref.current = on_data_synced;
  on_deletions_synced_ref.current = on_deletions_synced;
  on_sync_status_change_ref.current = on_sync_status_change;
  on_documents_uploaded_ref.current = on_documents_uploaded;
  on_log_ref.current = on_log;
  on_dirty_records_cleared_ref.current = on_dirty_records_cleared;
  on_sync_cycle_finished_ref.current = on_sync_cycle_finished;

  React.useEffect(() => {
    schema_verified_user_ref.current = null;
  }, [user?.id]);

  const set_status = (status: SyncStatus, error: string | null = null) => {
    sync_status_ref.current = status;
    on_sync_status_change_ref.current(status, error);
  };

  const log = (
    type: SyncLogEntry["type"],
    message: string,
    details?: string,
  ) => {
    if (on_log_ref.current) on_log_ref.current({ type, message, details });
  };

  const mergePendingFollowUp = (req: {
    mode: "bidirectional" | "full" | "push" | "pull";
    force?: boolean;
    explicitDirtyOnly?: boolean;
    hintedTables?: string[];
    recordIdsByTable?: Record<string, string[]>;
    deletionHints?: SyncDeletion[];
    reason?: string;
  }) => {
    const q = pending_followup_ref.current;
    if (!q.requested) {
      q.requested = true;
      q.mode = req.mode;
    } else if (q.mode === "full" || req.mode === "full") {
      q.mode = "full";
    } else if (
      q.mode === "bidirectional" ||
      req.mode === "bidirectional" ||
      q.mode !== req.mode
    ) {
      q.mode = "bidirectional";
    }
    if (req.force) q.force = true;
    if (req.explicitDirtyOnly) q.explicitDirtyOnly = true;
    (req.hintedTables || []).forEach((t) => q.hintedTables.add(t));
    if (req.recordIdsByTable) {
      Object.entries(req.recordIdsByTable).forEach(([tbl, ids]) => {
        if (!q.recordIdsByTable[tbl]) q.recordIdsByTable[tbl] = new Set();
        ids.forEach((id) => q.recordIdsByTable[tbl].add(id));
      });
    }
    if (req.deletionHints) {
      req.deletionHints.forEach((d) => {
        if (d.table_name && d.record_id) {
          q.deletionHints.set(`${d.table_name}:${d.record_id}`, d);
        }
      });
    }
    if (req.reason) q.reasons.add(req.reason);
  };

  const ensureSchemaReadyForCycle = async (
    currentUserId: string,
    runId: number,
    cycleId: number,
    reason: string,
  ): Promise<boolean> => {
    log("info", `دورة #${cycleId} (${reason}): بدء المزامنة والتحقق من الاتصال.`);
    if (schema_verified_user_ref.current === currentUserId) {
      return true;
    }
    set_status("syncing", "التحقق من الخادم...");
    const schema_check = await check_supabase_schema();
    if (!sync_tracker_ref.current.isActiveRun(runId)) return false;

    if (!schema_check.success) {
      if (schema_check.error === "unconfigured") {
        set_status("unconfigured");
        log("error", "Supabase غير مهيأ.");
      } else if (schema_check.error === "uninitialized") {
        set_status(
          "uninitialized",
          `قاعدة البيانات غير مهيأة: ${schema_check.message}`,
        );
        log("error", "قاعدة البيانات غير مهيأة.", schema_check.message);
      } else {
        set_status("error", `فشل الاتصال: ${schema_check.message}`);
        log("error", "فشل الاتصال بالخادم.", schema_check.message);
      }
      return false;
    }

    schema_verified_user_ref.current = currentUserId;
    return true;
  };

  const handleSyncError = (err: any, prefix: string = "فشل المزامنة"): SyncRunResult => {
    const error_message_raw = String(err?.message || "").toLowerCase();
    let error_message = err?.message || "حدث خطأ غير متوقع.";
    console.error("CRITICAL: Sync failed with error:", err);
    log("error", `${prefix}.`, error_message);

    if (
      error_message_raw.includes("failed to fetch") ||
      error_message_raw.includes("abort") ||
      error_message_raw.includes("lock") ||
      error_message_raw.includes("network")
    ) {
      error_message =
        "تعذر الاتصال بالخادم. يرجى التحقق من اتصالك بالإنترنت، أو التأكد من أن مشروع Supabase الخاص بك يعمل (غير متوقف).";
    }

    const isSchemaMismatch =
      (error_message_raw.includes("column") &&
        error_message_raw.includes("does not exist")) ||
      (error_message_raw.includes("relation") &&
        error_message_raw.includes("does not exist"));

    if (isSchemaMismatch) {
      schema_verified_user_ref.current = null;
      set_status(
        "uninitialized",
        `هناك عدم تطابق في مخطط قاعدة البيانات: ${error_message}`,
      );
      return "error";
    }
    if (err?.table) error_message = `[جدول: ${err.table}] ${error_message}`;
    set_status("error", `${prefix}: ${error_message}`);
    return "error";
  };

  const manual_sync_ref = React.useRef<
    ((options?: ManualSyncOptions) => Promise<SyncRunResult>) | null
  >(null);
  const executePullRunRef = React.useRef<
    ((
      hintedTables?: string[],
      reason?: string,
      extras?: {
        recordIdsByTable?: Record<string, string[]>;
        deletionHints?: SyncDeletion[];
      },
    ) => Promise<SyncRunResult>) | null
  >(null);

  const scheduleFollowUpIfNeeded = (wasCancelled: boolean) => {
    if (
      wasCancelled ||
      !pending_followup_ref.current.requested ||
      sync_tracker_ref.current.isRunning()
    ) {
      return;
    }
    const q = pending_followup_ref.current;
    const nextMode = q.mode;
    const nextForce = q.force;
    const nextExplicitDirtyOnly = q.explicitDirtyOnly;
    const nextTables = Array.from(q.hintedTables);
    const nextRecordIdsByTable: Record<string, string[]> = {};
    Object.entries(q.recordIdsByTable).forEach(([tbl, idSet]) => {
      if (idSet.size > 0) nextRecordIdsByTable[tbl] = Array.from(idSet);
    });
    const nextDeletionHints = Array.from(q.deletionHints.values());
    const nextReason =
      Array.from(q.reasons).join(" + ") || "متابعة طلب أثناء دورة سابقة";

    q.requested = false;
    q.mode = "pull";
    q.force = false;
    q.explicitDirtyOnly = false;
    q.hintedTables.clear();
    q.recordIdsByTable = {};
    q.deletionHints.clear();
    q.reasons.clear();

    if (fetch_timeout_ref.current) {
      clearTimeout(fetch_timeout_ref.current);
      fetch_timeout_ref.current = null;
    }
    fetch_timeout_ref.current = setTimeout(() => {
      fetch_timeout_ref.current = null;
      if (nextMode === "pull") {
        void executePullRunRef.current?.(
          nextTables.length > 0 ? nextTables : undefined,
          nextReason,
          {
            recordIdsByTable:
              Object.keys(nextRecordIdsByTable).length > 0
                ? nextRecordIdsByTable
                : undefined,
            deletionHints:
              nextDeletionHints.length > 0 ? nextDeletionHints : undefined,
          },
        );
      } else {
        void manual_sync_ref.current?.({
          mode: nextMode,
          force: nextForce,
          explicitDirtyOnly: nextExplicitDirtyOnly,
          recordIdsByTable:
            Object.keys(nextRecordIdsByTable).length > 0
              ? nextRecordIdsByTable
              : undefined,
          deletionHints:
            nextDeletionHints.length > 0 ? nextDeletionHints : undefined,
          reason: nextReason,
        });
      }
    }, 220);
  };

  const cancel_sync = React.useCallback(() => {
    const hadPendingTimeout = Boolean(fetch_timeout_ref.current);
    if (fetch_timeout_ref.current) {
      clearTimeout(fetch_timeout_ref.current);
      fetch_timeout_ref.current = null;
    }
    pending_followup_ref.current.requested = false;
    pending_followup_ref.current.mode = "pull";
    pending_followup_ref.current.force = false;
    pending_followup_ref.current.explicitDirtyOnly = false;
    pending_followup_ref.current.hintedTables.clear();
    pending_followup_ref.current.recordIdsByTable = {};
    pending_followup_ref.current.deletionHints.clear();
    pending_followup_ref.current.reasons.clear();

    const wasRunning =
      sync_tracker_ref.current.isRunning() ||
      sync_status_ref.current === "syncing" ||
      hadPendingTimeout;

    sync_tracker_ref.current.cancelAll();
    globalSyncMutex.releaseLock();

    if (wasRunning) {
      log("warning", "تم إيقاف المزامنة يدوياً.");
    }
    set_status("synced", "تم إيقاف المزامنة");
  }, []);

  const manual_sync = React.useCallback(
    async (options?: ManualSyncOptions): Promise<SyncRunResult> => {
      const requestedMode = options?.mode || "bidirectional";
      const requestedReason =
        options?.reason ||
        (requestedMode === "push"
          ? "رفع تعديلات محلية"
          : requestedMode === "full"
            ? "مزامنة يدوية كاملة"
            : "مزامنة ثنائية");

      if (
        sync_tracker_ref.current.isRunning() ||
        sync_status_ref.current === "syncing"
      ) {
        mergePendingFollowUp({
          mode: requestedMode,
          force: options?.force,
          explicitDirtyOnly: options?.explicitDirtyOnly,
          recordIdsByTable: options?.recordIdsByTable,
          deletionHints: options?.deletionHints,
          reason: requestedReason,
        });
        return "skipped";
      }
      if (is_auth_loading) return "skipped";

      const has_pending_deletions = Object.values(
        deleted_ids_ref.current || {},
      ).some((arr: any) => Array.isArray(arr) && arr.length > 0);
      const has_pending_docs = (
        local_data_ref.current?.documents || []
      ).some((d) => isDocumentPendingCloudUpload(d, excluded_doc_ids_ref.current));
      const has_queued_dirty = hasDirtyRecordsInMap(dirty_records_ref?.current);

      const current_user = user_ref.current;
      const officeOwnerId =
        effective_user_id_ref.current || current_user?.id || null;
      const existingCursor = current_user
        ? loadSyncCursor(current_user.id, officeOwnerId)
        : null;

      if (
        !options?.force &&
        options?.mode !== "full" &&
        !is_dirty_ref.current &&
        !has_queued_dirty &&
        !has_pending_deletions &&
        !has_pending_docs &&
        sync_status_ref.current === "synced" &&
        existingCursor?.fullSyncCompletedAt
      ) {
        return "skipped";
      }

      if (!is_online || !current_user) {
        set_status(
          "error",
          is_online
            ? "يجب تسجيل الدخول للمزامنة."
            : "يجب أن تكون متصلاً بالإنترنت للمزامنة.",
        );
        return "error";
      }

      if (fetch_timeout_ref.current) {
        clearTimeout(fetch_timeout_ref.current);
        fetch_timeout_ref.current = null;
      }

      const lockKey = `lawyer_sync_lock_${officeOwnerId || current_user.id}`;
      const mutexRes = await globalSyncMutex.runExclusive(
        lockKey,
        async () => {
          const runId = sync_tracker_ref.current.beginRun();
          if (runId === null) return "skipped";

          const cycleId = ++sync_cycle_counter_ref.current;
          const sync_start_mutation_version = mutation_version_ref?.current ?? 0;
          let wasCancelled = false;

          try {
            const schemaOk = await ensureSchemaReadyForCycle(
              current_user.id,
              runId,
              cycleId,
              requestedReason,
            );
            if (!sync_tracker_ref.current.isActiveRun(runId)) {
              wasCancelled = true;
              return "cancelled";
            }
            if (!schemaOk) return "error";

            const direction =
              requestedMode === "push"
                ? "push"
                : requestedMode === "pull"
                  ? "pull"
                  : "bidirectional";

            const outcome = await executeSmartSyncCycle(
              {
                user: current_user,
                effectiveUserId: officeOwnerId || current_user.id,
                localData: local_data_ref.current,
                deletedIds: deleted_ids_ref.current,
                excludedDocIds: excluded_doc_ids_ref.current,
                dirtyRecordsByTable: dirty_records_ref?.current,
                isDirty: is_dirty_ref.current,
                isActiveRun: () => sync_tracker_ref.current.isActiveRun(runId),
                onDataSynced: on_data_synced_ref.current,
                onDeletionsSynced: on_deletions_synced_ref.current,
                onDocumentsUploaded: on_documents_uploaded_ref.current,
                onDirtyRecordsCleared: on_dirty_records_cleared_ref.current,
                getLatestLocalData: () => local_data_ref.current,
                getLatestDeletedIds: () => deleted_ids_ref.current,
                hasMutatedSinceStart: () =>
                  mutation_version_ref
                    ? mutation_version_ref.current !== sync_start_mutation_version
                    : false,
                log,
                setStatus: set_status,
              },
              {
                direction,
                forceFull: requestedMode === "full",
                recordIdsByTable: options?.recordIdsByTable,
                deletionHints: options?.deletionHints,
                explicitDirtyOnly: options?.explicitDirtyOnly,
                cycleId,
                reason: requestedReason,
              },
            );

            if (outcome.result === "cancelled") {
              wasCancelled = true;
            }
            return outcome.result;
          } catch (err: any) {
            if (!sync_tracker_ref.current.isActiveRun(runId)) {
              wasCancelled = true;
              return "cancelled";
            }
            return handleSyncError(err, "فشل المزامنة");
          } finally {
            sync_tracker_ref.current.finishRun(runId);
            on_sync_cycle_finished_ref.current?.(wasCancelled);
            scheduleFollowUpIfNeeded(wasCancelled);
          }
        },
        SYNC_CONFIG.SYNC_MUTEX_TIMEOUT_MS,
        () => {
          sync_tracker_ref.current.cancelAll();
        },
      );

      if (!mutexRes.acquired) {
        mergePendingFollowUp({
          mode: requestedMode,
          force: options?.force,
          explicitDirtyOnly: options?.explicitDirtyOnly,
          recordIdsByTable: options?.recordIdsByTable,
          deletionHints: options?.deletionHints,
          reason: requestedReason,
        });
        log("info", "دورة مزامنة قيد التنفيذ حالياً، تم جدولة دورة متابعة فور انتهائها.");
        return "skipped";
      }
      if (mutexRes.error) {
        sync_tracker_ref.current.cancelAll();
        on_sync_cycle_finished_ref.current?.(true);
        return handleSyncError(mutexRes.error, "انتهت مهلة المزامنة");
      }
      return mutexRes.result ?? "completed";
    },
    [is_online, is_auth_loading],
  );
  manual_sync_ref.current = manual_sync;

  const push_local_changes = React.useCallback(
    async (options?: {
      reason?: string;
      explicitDirtyOnly?: boolean;
    }): Promise<SyncRunResult> => {
      return manual_sync({
        mode: "push",
        explicitDirtyOnly: options?.explicitDirtyOnly ?? true,
        reason: options?.reason || "رفع التعديلات المحلية",
      });
    },
    [manual_sync],
  );

  const executePullRun = React.useCallback(
    async (
      hintedTables?: string[],
      reason: string = "سحب التحديثات السحابية",
      extras?: {
        recordIdsByTable?: Record<string, string[]>;
        deletionHints?: SyncDeletion[];
      },
    ): Promise<SyncRunResult> => {
      if (
        sync_tracker_ref.current.isRunning() ||
        sync_status_ref.current === "syncing"
      ) {
        mergePendingFollowUp({
          mode: "pull",
          hintedTables,
          recordIdsByTable: extras?.recordIdsByTable,
          deletionHints: extras?.deletionHints,
          reason,
        });
        return "skipped";
      }
      if (is_auth_loading) return "skipped";

      const has_pending_deletions_now = Object.values(
        deleted_ids_ref.current || {},
      ).some((arr: any) => Array.isArray(arr) && arr.length > 0);
      if (
        is_dirty_ref.current ||
        hasDirtyRecordsInMap(dirty_records_ref?.current) ||
        has_pending_deletions_now
      ) {
        // Local modifications waiting -> run bidirectional so local edits are preserved and pushed atomically
        return manual_sync({
          mode: "bidirectional",
          recordIdsByTable: extras?.recordIdsByTable,
          deletionHints: extras?.deletionHints,
          reason: `${reason} مع وجود تعديلات محلية`,
        });
      }

      const current_user = user_ref.current;
      if (!is_online || !current_user) return "skipped";

      const officeOwnerId =
        effective_user_id_ref.current || current_user.id;
      const lockKey = `lawyer_sync_lock_${officeOwnerId}`;

      const mutexRes = await globalSyncMutex.runExclusive(
        lockKey,
        async () => {
          const runId = sync_tracker_ref.current.beginRun();
          if (runId === null) return "skipped";

          const cycleId = ++sync_cycle_counter_ref.current;
          const refresh_start_mutation_version = mutation_version_ref?.current ?? 0;
          let wasCancelled = false;

          try {
            const schemaOk = await ensureSchemaReadyForCycle(
              current_user.id,
              runId,
              cycleId,
              reason,
            );
            if (!sync_tracker_ref.current.isActiveRun(runId)) {
              wasCancelled = true;
              return "cancelled";
            }
            if (!schemaOk) return "error";

            const outcome = await executeSmartSyncCycle(
              {
                user: current_user,
                effectiveUserId: officeOwnerId,
                localData: local_data_ref.current,
                deletedIds: deleted_ids_ref.current,
                excludedDocIds: excluded_doc_ids_ref.current,
                dirtyRecordsByTable: dirty_records_ref?.current,
                isDirty: is_dirty_ref.current,
                isActiveRun: () => sync_tracker_ref.current.isActiveRun(runId),
                onDataSynced: on_data_synced_ref.current,
                onDeletionsSynced: on_deletions_synced_ref.current,
                onDocumentsUploaded: on_documents_uploaded_ref.current,
                onDirtyRecordsCleared: on_dirty_records_cleared_ref.current,
                getLatestLocalData: () => local_data_ref.current,
                getLatestDeletedIds: () => deleted_ids_ref.current,
                hasMutatedSinceStart: () =>
                  mutation_version_ref
                    ? mutation_version_ref.current !== refresh_start_mutation_version
                    : false,
                log,
                setStatus: set_status,
              },
              {
                direction: "pull",
                hintedTables,
                recordIdsByTable: extras?.recordIdsByTable,
                deletionHints: extras?.deletionHints,
                cycleId,
                reason,
              },
            );

            if (outcome.result === "cancelled") {
              wasCancelled = true;
            }
            return outcome.result;
          } catch (err: any) {
            if (!sync_tracker_ref.current.isActiveRun(runId)) {
              wasCancelled = true;
              return "cancelled";
            }
            return handleSyncError(err, "فشل التحديث");
          } finally {
            sync_tracker_ref.current.finishRun(runId);
            on_sync_cycle_finished_ref.current?.(wasCancelled);
            scheduleFollowUpIfNeeded(wasCancelled);
          }
        },
        SYNC_CONFIG.SYNC_MUTEX_TIMEOUT_MS,
        () => {
          sync_tracker_ref.current.cancelAll();
        },
      );

      if (!mutexRes.acquired) {
        mergePendingFollowUp({
          mode: "pull",
          hintedTables,
          recordIdsByTable: extras?.recordIdsByTable,
          deletionHints: extras?.deletionHints,
          reason,
        });
        return "skipped";
      }
      if (mutexRes.error) {
        sync_tracker_ref.current.cancelAll();
        on_sync_cycle_finished_ref.current?.(true);
        return handleSyncError(mutexRes.error, "انتهت مهلة التحديث");
      }
      return mutexRes.result ?? "completed";
    },
    [is_online, is_auth_loading, manual_sync],
  );
  executePullRunRef.current = executePullRun;

  const fetch_and_refresh = React.useCallback(
    async (options?: PullSyncOptions): Promise<SyncRunResult> => {
      if (options?.immediate) {
        if (fetch_timeout_ref.current) {
          clearTimeout(fetch_timeout_ref.current);
          fetch_timeout_ref.current = null;
        }
        return executePullRun(
          options.hintedTables,
          options.reason || "سحب فوري من السحابة",
          {
            recordIdsByTable: options.recordIdsByTable,
            deletionHints: options.deletionHints,
          },
        );
      }

      if (options?.hintedTables) {
        options.hintedTables.forEach((t) =>
          pending_followup_ref.current.hintedTables.add(t),
        );
      }
      if (options?.recordIdsByTable) {
        Object.entries(options.recordIdsByTable).forEach(([tbl, ids]) => {
          if (!pending_followup_ref.current.recordIdsByTable[tbl]) {
            pending_followup_ref.current.recordIdsByTable[tbl] = new Set();
          }
          ids.forEach((id) =>
            pending_followup_ref.current.recordIdsByTable[tbl].add(id),
          );
        });
      }
      if (options?.deletionHints) {
        options.deletionHints.forEach((d) => {
          if (d.table_name && d.record_id) {
            pending_followup_ref.current.deletionHints.set(
              `${d.table_name}:${d.record_id}`,
              d,
            );
          }
        });
      }

      if (fetch_timeout_ref.current) {
        clearTimeout(fetch_timeout_ref.current);
        fetch_timeout_ref.current = null;
      }

      return new Promise((resolve) => {
        fetch_timeout_ref.current = setTimeout(async () => {
          fetch_timeout_ref.current = null;
          const accumulatedTables = Array.from(
            pending_followup_ref.current.hintedTables,
          );
          const accumulatedRecordIds: Record<string, string[]> = {};
          Object.entries(
            pending_followup_ref.current.recordIdsByTable,
          ).forEach(([tbl, idSet]) => {
            if (idSet.size > 0) accumulatedRecordIds[tbl] = Array.from(idSet);
          });
          const accumulatedDeletionHints = Array.from(
            pending_followup_ref.current.deletionHints.values(),
          );
          pending_followup_ref.current.hintedTables.clear();
          pending_followup_ref.current.recordIdsByTable = {};
          pending_followup_ref.current.deletionHints.clear();

          const res = await executePullRun(
            accumulatedTables.length > 0 ? accumulatedTables : undefined,
            options?.reason || "تحديث مجدول من السحابة",
            {
              recordIdsByTable:
                Object.keys(accumulatedRecordIds).length > 0
                  ? accumulatedRecordIds
                  : undefined,
              deletionHints:
                accumulatedDeletionHints.length > 0
                  ? accumulatedDeletionHints
                  : undefined,
            },
          );
          resolve(res);
        }, SYNC_CONFIG.REALTIME_DEBOUNCE_MS);
      });
    },
    [executePullRun],
  );

  return {
    manual_sync,
    push_local_changes,
    pull_remote_changes: fetch_and_refresh,
    fetch_and_refresh,
    cancel_sync,
    is_sync_running: () => sync_tracker_ref.current.isRunning(),
  };
};
