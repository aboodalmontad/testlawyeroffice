import { get_supabase_client } from "../supabaseClient";
import {
  Client,
  AdminTask,
  Appointment,
  AccountingEntry,
  Invoice,
  InvoiceItem,
  CaseDocument,
  Profile,
  SiteFinancialEntry,
  SyncDeletion,
  AuditLogEntry,
} from "../types";
import type { User } from "@supabase/supabase-js";
import { safe_revive_date, to_input_date_string } from "../utils/dateUtils";
import {
  canAccessSpecificRecord,
  canAssistantAccessOffice,
  enforceVisibilityOnFlatData,
  getTaskAndSessionVisibilityState,
  isAssistantProfile,
  normalizePermissions,
} from "../utils/visibilityControl";
import {
  calculateBackoffWithJitter,
  canUseIncrementalCursorForTable,
  computeSafeDeletionLookbackId,
  computeSafeSinceIso,
  deduplicateRecordsById,
  deduplicateSyncDeletions,
  globalLookupCache,
  markTableUpdatedAtUnsupported,
  SYNC_CONFIG,
  SYNC_TABLE_CAPABILITIES,
  SYNC_TABLE_SELECT_COLUMNS,
  SyncCursorState,
  SyncExecutionMode,
} from "../utils/smartSync";
import {
  decodeAppointmentMetadata,
  encodeAppointmentTitleWithMetadata,
} from "../utils/appealReminderUtils";

export interface FetchDataOptions {
  mode?: SyncExecutionMode;
  cursor?: SyncCursorState | null;
  tables?: string[];
  recordIdsByTable?: Record<string, string[]>;
  includeSyncDeletions?: boolean;
  knownRequesterProfile?: Partial<Profile> | null;
  supabaseClient?: any;
  onTableFallback?: (table: string) => void;
}

export interface FetchDeletionsOptions {
  mode?: SyncExecutionMode;
  cursor?: SyncCursorState["deletions"] | null;
  knownOfficeUserIds?: string[];
  targetedRecordIds?: string[];
  supabaseClient?: any;
}

export type FlatData = {
  clients: Omit<Client, "cases">[];
  cases: any[];
  stages: any[];
  sessions: any[];
  admin_tasks: AdminTask[];
  appointments: Appointment[];
  accounting_entries: AccountingEntry[];
  assistants: { name: string }[];
  invoices: Omit<Invoice, "items">[];
  invoice_items: InvoiceItem[];
  case_documents: CaseDocument[];
  profiles: Profile[];
  site_finances: SiteFinancialEntry[];
  audit_logs: AuditLogEntry[];
  sync_deletions: SyncDeletion[];
  voice_tasks: any[];
  voice_task_recipients: any[];
  stage_rollovers: any[];
};

export interface DeleteSyncRecordResult {
  table: string;
  recordId: string;
  success: boolean;
  deleted: boolean;
  logged: boolean;
  alreadyDeleted?: boolean;
  reason?: string;
}

export interface DeleteDataResult {
  confirmedByTable: Partial<Record<keyof FlatData, string[]>>;
  failedByTable: Partial<Record<keyof FlatData, Array<{ id: string; error: string }>>>;
  results: DeleteSyncRecordResult[];
}

export const check_supabase_schema = async (supabaseClientOverride?: any) => {
  const supabase = supabaseClientOverride || get_supabase_client();
  if (!supabase) {
    return {
      success: false,
      error: "unconfigured",
      message: "Supabase client is not configured.",
    };
  }

  const max_retries = 3;
  let attempt = 0;

  while (attempt < max_retries) {
    try {
      // Test a simple query to verify connection and credentials
      const { error } = await supabase
        .from("profiles")
        .select("id", { head: true, count: "exact" })
        .limit(1);

      if (error) {
        console.error("Supabase schema check error:", error);
        const message = String(error.message || "").toLowerCase();
        if (
          message.includes("failed to fetch") ||
          message.includes("abort") ||
          message.includes("lock") ||
          message.includes("network")
        ) {
          if (attempt < max_retries - 1) {
            attempt++;
            console.warn(
              `check_supabase_schema attempt ${attempt} failed: ${message}. Retrying...`,
            );
            await new Promise((resolve) =>
              setTimeout(resolve, 1000 * attempt + Math.random() * 500),
            );
            continue;
          }
          return {
            success: false,
            error: "network",
            message:
              "تعذر الاتصال بالخادم. يرجى التحقق من اتصال الإنترنت أو إعدادات CORS.",
          };
        }
        if (error.code === "42P01") {
          return {
            success: false,
            error: "uninitialized",
            message: "قاعدة البيانات غير مهيأة بشكل كامل.",
          };
        }
        throw error;
      }
      return { success: true, error: null, message: "" };
    } catch (err: any) {
      console.error("CRITICAL: check_supabase_schema exception:", err);
      const message = String(err.message || "").toLowerCase();
      if (
        (message.includes("failed to fetch") ||
          message.includes("abort") ||
          message.includes("lock") ||
          message.includes("network")) &&
        attempt < max_retries - 1
      ) {
        attempt++;
        await new Promise((resolve) =>
          setTimeout(resolve, 1000 * attempt + Math.random() * 500),
        );
        continue;
      }
      return {
        success: false,
        error: "unknown",
        message: `حدث خطأ غير متوقع أثناء فحص الاتصال: ${err.message || "خطأ غير معروف"}`,
      };
    }
  }
  return {
    success: false,
    error: "unknown",
    message: "فشل الاتصال بعد عدة محاولات.",
  };
};

export const fetch_data_from_supabase = async (
  user_id?: string,
  options?: FetchDataOptions,
): Promise<Partial<FlatData>> => {
  const supabase = options?.supabaseClient || get_supabase_client();
  if (!supabase) throw new Error("Supabase client not available.");
  const syncMode: SyncExecutionMode = options?.mode || "full";
  const includeSyncDeletions = options?.includeSyncDeletions !== false;

  // 1. Determine if the REQUESTER is an admin or restricted assistant
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const currentUser = session?.user;
  let is_admin_user = false;
  let lawyer_id: string | null = null;
  let requesterProfile: any = null;

  if (currentUser) {
    const cacheKey = `profile_${currentUser.id}`;
    const hasSubscriptionSnapshot = (p: any): boolean =>
      Boolean(
        p &&
          (p.role === "admin" ||
            p.lawyer_id ||
            p.subscription_package_id !== undefined ||
            p.subscription_phase !== undefined),
      );
    let profile: any =
      syncMode === "incremental"
        ? (options?.knownRequesterProfile &&
          options.knownRequesterProfile.id === currentUser.id &&
          hasSubscriptionSnapshot(options.knownRequesterProfile)
            ? options.knownRequesterProfile
            : (() => {
                const cached = globalLookupCache.get(cacheKey, 60 * 1000);
                return hasSubscriptionSnapshot(cached) ? cached : null;
              })())
        : null;

    if (!profile) {
      const { data: fetchedProfile, error: fetchedProfileErr } = await supabase
        .from("profiles")
        .select(SYNC_TABLE_SELECT_COLUMNS.profiles || "id, full_name, role, lawyer_id, permissions, is_approved, is_active, updated_at")
        .eq("id", currentUser.id)
        .maybeSingle();
      if (
        fetchedProfileErr &&
        (fetchedProfileErr.code === "42703" ||
          fetchedProfileErr.code === "PGRST204" ||
          /column .* does not exist/i.test(fetchedProfileErr.message || ""))
      ) {
        const { data: fallbackProfile } = await supabase
          .from("profiles")
          .select("*")
          .eq("id", currentUser.id)
          .maybeSingle();
        profile = fallbackProfile;
      } else {
        profile = fetchedProfile;
      }
      if (profile) globalLookupCache.set(cacheKey, profile);
    }

    requesterProfile = profile;
    is_admin_user = profile?.role === "admin";
    lawyer_id = profile?.lawyer_id;

    const adminEmails = [
      "nahwiabdo@gmail.com",
      "avocat.nahwi@gmail.com",
      "sy963958932922@email.com",
    ];
    if (
      !is_admin_user &&
      currentUser.email &&
      adminEmails.includes(currentUser.email)
    ) {
      is_admin_user = true;
    }
  }

  // Cross-office protection: non-admin users cannot fetch another office's data
  if (!is_admin_user && user_id && currentUser) {
    const allowedOfficeOwnerId = lawyer_id || currentUser.id;
    if (user_id !== currentUser.id && user_id !== allowedOfficeOwnerId) {
      throw new Error("غير مصرح بالوصول إلى بيانات مكتب آخر.");
    }
  }

  const requesterPermissions = normalizePermissions(
    requesterProfile?.permissions,
    requesterProfile,
  );
  if (
    !is_admin_user &&
    isAssistantProfile(requesterProfile) &&
    !canAssistantAccessOffice(requesterProfile, requesterPermissions)
  ) {
    return {
      clients: [],
      cases: [],
      stages: [],
      sessions: [],
      admin_tasks: [],
      appointments: [],
      accounting_entries: [],
      assistants: [],
      invoices: [],
      invoice_items: [],
      case_documents: [],
      profiles: requesterProfile ? [requesterProfile] : [],
      site_finances: [],
      sync_deletions: [],
      voice_tasks: [],
      voice_task_recipients: [],
    };
  }
  const requesterVisibility = getTaskAndSessionVisibilityState({
    permissions: requesterPermissions,
    profile: requesterProfile,
    requestedViewMode: "all",
  });
  const enforceAssistantScope =
    !is_admin_user && isAssistantProfile(requesterProfile);

  // If a user_id is provided AND it's different from the requester,
  // it's likely a specific backup request (e.g. from AdminPage).
  // If it's the same as the requester or missing, it's a normal sync.
  const is_specific_user_request = !!(user_id && user_id !== currentUser?.id);

  // We should fetch everything IF the requester is admin AND it's NOT a specific user backup request.
  const should_fetch_everything = is_admin_user && !is_specific_user_request;

  // For the query logic below, we'll use is_admin_user to mean "should fetch everything"
  const effective_is_admin = should_fetch_everything;
  const fallbackSelectAllTables = new Set<string>();

  const query = (
    table: string,
    all_user_ids?: string[],
    applyIncrementalFilter: boolean = true,
  ) => {
    const selectCols = fallbackSelectAllTables.has(table)
      ? "*"
      : SYNC_TABLE_SELECT_COLUMNS[table] || "*";
    let q = supabase.from(table).select(selectCols);

    if (!(table === "profiles" && is_admin_user)) {
      if (all_user_ids && all_user_ids.length > 0) {
        if (
          table !== "profiles" &&
          table !== "assistants" &&
          table !== "voice_tasks" &&
          table !== "voice_task_recipients"
        ) {
          q = q.in("user_id", all_user_ids);
        }
        if (table === "assistants") {
          q = q.in("user_id", all_user_ids);
        }
        if (table === "profiles") {
          q = q.in("id", all_user_ids);
        }
        if (table === "voice_tasks") {
          q = q.in("sender_id", all_user_ids);
        }
        if (table === "voice_task_recipients") {
          q = q.in("recipient_id", all_user_ids);
        }
      } else if (!effective_is_admin) {
        const user_id_to_query = lawyer_id || user_id || currentUser?.id;
        if (user_id_to_query) {
          if (
            table !== "profiles" &&
            table !== "assistants" &&
            table !== "voice_tasks" &&
            table !== "voice_task_recipients"
          ) {
            q = q.eq("user_id", user_id_to_query);
          }
          if (table === "assistants") {
            q = q.eq("user_id", user_id_to_query);
          }
          if (table === "profiles") {
            q = q.or(
              `id.eq.${user_id_to_query},lawyer_id.eq.${user_id_to_query}`,
            );
          }
          if (table === "voice_tasks") {
            q = q.eq("sender_id", user_id_to_query);
          }
          if (table === "voice_task_recipients") {
            q = q.eq("recipient_id", user_id_to_query);
          }
        }
        if (
          enforceAssistantScope &&
          requesterVisibility.isManagerRestricted &&
          (table === "admin_tasks" || table === "sessions")
        ) {
          q = q
            .not("assignee", "is", null)
            .neq("assignee", "بدون تخصيص")
            .neq("assignee", "الجميع");
        }
      }
    }

    const cap = SYNC_TABLE_CAPABILITIES[table];
    const targetedIds = options?.recordIdsByTable?.[table];
    const hasTargetedIds =
      Array.isArray(targetedIds) &&
      targetedIds.length > 0 &&
      targetedIds.length <= 100 &&
      Boolean(cap?.idField);

    if (hasTargetedIds && cap?.idField) {
      q = q.in(cap.idField, targetedIds);
    } else if (
      applyIncrementalFilter &&
      syncMode === "incremental" &&
      canUseIncrementalCursorForTable(table)
    ) {
      const tableCursor = options?.cursor?.tables?.[table];
      if (tableCursor?.updatedAt && cap?.updatedAtField) {
        const safeSince = computeSafeSinceIso(
          tableCursor.updatedAt,
          SYNC_CONFIG.SAFETY_OVERLAP_MS,
        );
        q = q.gte(cap.updatedAtField, safeSince || tableCursor.updatedAt);
      }
    }

    if (cap?.updatedAtField && canUseIncrementalCursorForTable(table)) {
      q = q.order(cap.updatedAtField, { ascending: true });
    }
    if (cap?.idField) {
      q = q.order(cap.idField, { ascending: true });
    }

    return q;
  };

  const fetch_table = async (table: string, all_user_ids?: string[]) => {
    if (
      options?.tables &&
      options.tables.length > 0 &&
      !options.tables.includes(table)
    ) {
      return [];
    }
    if (table === "site_finances" && !effective_is_admin) {
      return [];
    }
    if (enforceAssistantScope) {
      if (table === "clients" && !requesterVisibility.canViewClients) return [];
      if ((table === "cases" || table === "stages") && !requesterVisibility.canViewCases) {
        return [];
      }
      if (table === "admin_tasks" && !requesterVisibility.canViewTasks) return [];
      if (table === "sessions" && !requesterVisibility.canViewSessions) return [];
      if (
        (table === "accounting_entries" || table === "invoices" || table === "invoice_items") &&
        !requesterPermissions.can_view_finance
      ) {
        return [];
      }
      if (
        table === "case_documents" &&
        (!requesterPermissions.can_view_documents || !requesterVisibility.canViewCases)
      ) {
        return [];
      }
    }
    let all_data: any[] = [];
    let from = 0;
    const PAGE_SIZE = SYNC_CONFIG.DEFAULT_PAGE_SIZE;
    let has_more = true;
    let useIncrementalFilter = syncMode === "incremental";

    while (has_more) {
      let table_attempt = 0;
      const table_max_retries = 3;
      let chunk: any[] = [];

      while (table_attempt < table_max_retries) {
        try {
          const res = await query(
            table,
            all_user_ids,
            useIncrementalFilter,
          ).range(from, from + PAGE_SIZE - 1);
          if (res.error) throw res.error;
          chunk = res.data || [];
          break;
        } catch (err: any) {
          const message = String(err.message || "").toLowerCase();
          const is_missing_table_error =
            err.code === "42P01" ||
            (message.includes("relation") && message.includes("does not exist"));

          if (is_missing_table_error) {
            console.warn(
              `Table "${table}" does not exist in Supabase database. Gracefully skipping and returning empty array.`,
            );
            return [];
          }

          const is_missing_updated_at_error =
            (err.code === "42703" ||
              err.code === "PGRST204" ||
              message.includes("column") ||
              message.includes("does not exist")) &&
            message.includes("updated_at");

          if (is_missing_updated_at_error && canUseIncrementalCursorForTable(table)) {
            console.warn(
              `Table "${table}" does not support updated_at cursor on this DB. Falling back cleanly to unfiltered fetch.`,
            );
            markTableUpdatedAtUnsupported(table);
            options?.onTableFallback?.(table);
            useIncrementalFilter = false;
            from = 0;
            all_data = [];
            continue;
          }

          const is_missing_column_error =
            err.code === "42703" ||
            err.code === "PGRST204" ||
            (message.includes("column") && message.includes("does not exist"));
          if (is_missing_column_error && !fallbackSelectAllTables.has(table)) {
            fallbackSelectAllTables.add(table);
            continue;
          }

          table_attempt++;
          const is_network_error =
            message.includes("failed to fetch") ||
            message.includes("abort") ||
            message.includes("lock") ||
            message.includes("network");

          if (is_network_error && table_attempt < table_max_retries) {
            console.warn(
              `Fetch table ${table} attempt ${table_attempt} failed: ${message}. Retrying...`,
            );
            await new Promise((resolve) =>
              setTimeout(resolve, calculateBackoffWithJitter(table_attempt)),
            );
            continue;
          }
          // Abort sync cycle rather than advancing cursors when a table fetch fails
          throw err;
        }
      }

      all_data = [...all_data, ...chunk];

      if (chunk.length < PAGE_SIZE) {
        has_more = false;
      } else {
        from += PAGE_SIZE;
      }
    }

    if (all_data.length === 0 && from > 0) {
      throw new Error(
        `Failed to fetch data from ${table} after multiple attempts.`,
      );
    }

    return deduplicateRecordsById(table, all_data);
  };

  const max_retries = 2;
  let attempt = 0;

  while (attempt < max_retries) {
    try {
      // Determine all relevant user IDs if a specific user_id backup is requested
      let all_user_ids: string[] | undefined = undefined;
      let all_profile_ids: string[] | undefined = undefined;
      if (user_id && !should_fetch_everything && is_admin_user) {
        const { data: assistants } = await supabase
          .from("profiles")
          .select("id")
          .eq("lawyer_id", user_id);
        all_user_ids = [user_id, ...(assistants?.map((a: any) => a.id) || [])];
        all_profile_ids = [...all_user_ids];
        if (currentUser?.id && !all_profile_ids.includes(currentUser.id)) {
          all_profile_ids.push(currentUser.id);
        }
      }

      const run_in_batches = async <T>(
        tasks: (() => Promise<T>)[],
        batch_size: number = SYNC_CONFIG.INCREMENTAL_BATCH_SIZE,
      ): Promise<T[]> => {
        const results: T[] = [];
        for (let i = 0; i < tasks.length; i += batch_size) {
          const batch = tasks.slice(i, i + batch_size);
          const batch_results = await Promise.all(batch.map((fn) => fn()));
          results.push(...batch_results);
        }
        return results;
      };

      const batchSize =
        syncMode === "incremental"
          ? SYNC_CONFIG.INCREMENTAL_BATCH_SIZE
          : 5;

      const [
        clients,
        admin_tasks,
        appointments,
        accounting_entries,
        assistants,
        invoices,
        cases,
        stages,
        sessions,
        invoice_items,
        case_documents,
        site_finances,
        sync_deletions,
        voice_tasks,
        voice_task_recipients,
        profiles,
      ] = await run_in_batches(
        [
          () => fetch_table("clients", all_user_ids),
          () => fetch_table("admin_tasks", all_user_ids),
          () => fetch_table("appointments", all_user_ids),
          () => fetch_table("accounting_entries", all_user_ids),
          () => fetch_table("assistants", all_user_ids),
          () => fetch_table("invoices", all_user_ids),
          () => fetch_table("cases", all_user_ids),
          () => fetch_table("stages", all_user_ids),
          () => fetch_table("sessions", all_user_ids),
          () => fetch_table("invoice_items", all_user_ids),
          () => fetch_table("case_documents", all_user_ids),
          () => fetch_table("site_finances", all_user_ids),
          () =>
            includeSyncDeletions && syncMode === "full"
              ? fetch_table("sync_deletions", all_user_ids)
              : Promise.resolve([]),
          () => fetch_table("voice_tasks", all_user_ids),
          () => fetch_table("voice_task_recipients", all_user_ids),
          () => fetch_table("profiles", all_profile_ids),
        ],
        batchSize,
      );

      const mergedProfiles = Array.isArray(profiles) ? [...profiles] : [];
      if (
        requesterProfile?.id &&
        !mergedProfiles.some((p: any) => p?.id === requesterProfile.id)
      ) {
        mergedProfiles.push(requesterProfile);
      }

      const rawPayload = {
        clients,
        cases,
        stages,
        sessions,
        admin_tasks,
        appointments,
        accounting_entries,
        assistants,
        invoices,
        invoice_items,
        case_documents,
        profiles: mergedProfiles,
        site_finances,
        sync_deletions,
        voice_tasks,
        voice_task_recipients,
      };

      if (enforceAssistantScope) {
        const freshProfileFromBatch = (profiles || []).find(
          (p: any) => p.id === currentUser?.id,
        );
        const effectiveRequesterProfile =
          freshProfileFromBatch || requesterProfile;
        const effectiveRequesterPermissions = effectiveRequesterProfile
          ? normalizePermissions(
              effectiveRequesterProfile.permissions,
              effectiveRequesterProfile,
            )
          : requesterPermissions;
        if (freshProfileFromBatch && currentUser) {
          globalLookupCache.set(`profile_${currentUser.id}`, freshProfileFromBatch);
        }

        const officeOwnerId =
          effectiveRequesterProfile?.lawyer_id || lawyer_id || currentUser?.id;
        return enforceVisibilityOnFlatData(
          rawPayload,
          effectiveRequesterPermissions,
          effectiveRequesterProfile,
          officeOwnerId,
        );
      }

      return rawPayload;
    } catch (err: any) {
      attempt++;
      const message = String(err.message || "").toLowerCase();
      const is_abort =
        message.includes("abort") ||
        message.includes("lock") ||
        message.includes("failed to fetch") ||
        message.includes("network");

      if (is_abort && attempt < max_retries) {
        console.warn(
          `Global fetch attempt ${attempt} failed: ${message}. Retrying...`,
        );
        await new Promise((resolve) =>
          setTimeout(resolve, 1000 * attempt + Math.random() * 500),
        );
        continue;
      }
      console.error(
        "CRITICAL: fetch_data_from_supabase failed after retries:",
        err,
      );
      throw err;
    }
  }
  throw new Error("Failed to fetch data after multiple attempts.");
};

export const fetch_deletions_from_supabase = async (
  user_id?: string,
  options?: FetchDeletionsOptions,
): Promise<SyncDeletion[]> => {
  const supabase = options?.supabaseClient || get_supabase_client();
  if (!supabase) return [];
  const syncMode: SyncExecutionMode = options?.mode || "full";
  const thirty_days_ago = new Date(
    Date.now() - 30 * 24 * 60 * 60 * 1000,
  ).toISOString();

  const max_retries = 3;
  let attempt = 0;

  while (attempt < max_retries) {
    try {
      let target_user_ids: string[] = options?.knownOfficeUserIds
        ? [...options.knownOfficeUserIds]
        : [];
      if (target_user_ids.length === 0 && user_id) {
        target_user_ids.push(user_id);
        const { data: profile } = await supabase
          .from("profiles")
          .select("lawyer_id")
          .eq("id", user_id)
          .maybeSingle();
        const lawyer_id = profile?.lawyer_id || user_id;
        if (lawyer_id && !target_user_ids.includes(lawyer_id)) {
          target_user_ids.push(lawyer_id);
        }
        const { data: assistants } = await supabase
          .from("profiles")
          .select("id")
          .eq("lawyer_id", lawyer_id);
        if (assistants) {
          assistants.forEach((a: any) => {
            if (!target_user_ids.includes(a.id)) target_user_ids.push(a.id);
          });
        }
      }

      const PAGE_SIZE = SYNC_CONFIG.DEFAULT_PAGE_SIZE;
      let all_deletions: SyncDeletion[] = [];
      let from = 0;
      let has_more = true;

      while (has_more) {
        const delCols = SYNC_TABLE_SELECT_COLUMNS.sync_deletions || "*";
        let query = supabase.from("sync_deletions").select(delCols);
        if (target_user_ids.length > 0) {
          const filterStr =
            target_user_ids.map((id) => `user_id.eq.${id}`).join(",") +
            ",user_id.is.null";
          query = query.or(filterStr);
        }

        const safeLookbackId =
          syncMode === "incremental"
            ? computeSafeDeletionLookbackId(
                options?.cursor?.lastDeletionRowId,
                SYNC_CONFIG.DELETION_ID_LOOKBACK,
              )
            : null;
        const safeSinceDel =
          syncMode === "incremental"
            ? computeSafeSinceIso(
                options?.cursor?.lastDeletedAt,
                SYNC_CONFIG.DELETION_SAFETY_OVERLAP_MS,
              )
            : null;

        const targetedDeletionIds = options?.targetedRecordIds;
        const hasTargetedDeletionIds =
          Array.isArray(targetedDeletionIds) &&
          targetedDeletionIds.length > 0 &&
          targetedDeletionIds.length <= 100;

        if (hasTargetedDeletionIds) {
          query = query
            .in("record_id", targetedDeletionIds)
            .order("id", { ascending: true });
        } else if (syncMode === "incremental" && (safeLookbackId !== null || safeSinceDel)) {
          if (safeLookbackId !== null && safeSinceDel) {
            query = query.or(
              `id.gt.${safeLookbackId},deleted_at.gte.${safeSinceDel}`,
            );
          } else if (safeLookbackId !== null) {
            query = query.gt("id", safeLookbackId);
          } else if (safeSinceDel) {
            query = query.gte("deleted_at", safeSinceDel);
          }
          query = query.order("id", { ascending: true });
        } else {
          query = query
            .gte("deleted_at", thirty_days_ago)
            .order("id", { ascending: true });
        }

        const { data, error } = await query.range(from, from + PAGE_SIZE - 1);
        if (error) {
          const message = String(error.message || "").toLowerCase();
          const is_missing_table_error =
            error.code === "42P01" ||
            (message.includes("relation") && message.includes("does not exist"));
          if (is_missing_table_error) {
            console.warn("sync_deletions table does not exist; skipping.");
            return [];
          }
          throw error;
        }
        const chunk = (data || []) as SyncDeletion[];
        all_deletions = [...all_deletions, ...chunk];
        if (chunk.length < PAGE_SIZE) {
          has_more = false;
        } else {
          from += PAGE_SIZE;
        }
      }
      return deduplicateSyncDeletions(all_deletions);
    } catch (err: any) {
      const message = String(err.message || "").toLowerCase();
      if (
        err?.code === "42P01" ||
        (message.includes("relation") && message.includes("does not exist"))
      ) {
        return [];
      }
      if (
        (message.includes("abort") ||
          message.includes("lock") ||
          message.includes("failed to fetch") ||
          message.includes("network")) &&
        attempt < max_retries - 1
      ) {
        attempt++;
        await new Promise((resolve) =>
          setTimeout(resolve, calculateBackoffWithJitter(attempt)),
        );
        continue;
      }
      throw err;
    }
  }
  throw new Error("فشل جلب سجل المحذوفات من السحابة بعد عدة محاولات.");
};

export const isMissingRpcFunctionError = (
  err: any,
  fnName = "atomic_delete_sync_record",
): boolean => {
  if (!err) return false;
  const code = String(err.code || "").toUpperCase();
  const message = String(err.message || "").toLowerCase();
  const details = String(err.details || "").toLowerCase();
  const hint = String(err.hint || "").toLowerCase();
  const combined = `${message} ${details} ${hint}`;
  const fnLower = fnName.toLowerCase();

  if (code === "PGRST202" || code === "42883") {
    return true;
  }
  return (
    combined.includes(fnLower) &&
    (combined.includes("could not find the function") ||
      combined.includes("schema cache") ||
      combined.includes("does not exist") ||
      combined.includes("not found"))
  );
};

const OFFICE_USER_ID_DELETE_TABLES = new Set<keyof FlatData>([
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
]);

const executeLegacyTableDelete = async (
  supabase: any,
  table: keyof FlatData,
  primaryKeyColumn: string,
  recordId: string,
  officeUserId: string,
): Promise<{ deleted: boolean; logged: boolean }> => {
  let deleteQuery = supabase
    .from(table)
    .delete()
    .eq(primaryKeyColumn, recordId);
  if (officeUserId && OFFICE_USER_ID_DELETE_TABLES.has(table)) {
    deleteQuery = deleteQuery.eq("user_id", officeUserId);
  }
  const { error: delError } = await deleteQuery;
  if (delError) {
    throw delError;
  }

  let logged = false;
  if (table !== "profiles" && officeUserId) {
    try {
      const { data: existingTombstone, error: selectTombErr } = await supabase
        .from("sync_deletions")
        .select("id")
        .eq("table_name", table)
        .eq("record_id", recordId)
        .eq("user_id", officeUserId)
        .limit(1)
        .maybeSingle();

      if (!selectTombErr && existingTombstone) {
        logged = true;
      } else {
        const { error: insertTombErr } = await supabase
          .from("sync_deletions")
          .insert({
            table_name: table,
            record_id: recordId,
            user_id: officeUserId,
            deleted_at: new Date().toISOString(),
          });
        if (!insertTombErr) {
          logged = true;
        } else {
          const tombCode = String(insertTombErr?.code || "").toUpperCase();
          const tombMsg = String(insertTombErr?.message || "").toLowerCase();
          const isIgnorable =
            tombCode === "42P01" ||
            tombCode === "PGRST205" ||
            tombCode === "23505" ||
            (tombMsg.includes("relation") && tombMsg.includes("does not exist")) ||
            tombMsg.includes("duplicate");
          if (!isIgnorable) {
            console.warn(
              `Legacy sync_deletions tombstone warning for ${table}:${recordId}:`,
              insertTombErr,
            );
          }
        }
      }
    } catch (tombErr) {
      console.warn(
        `Legacy sync_deletions tombstone check skipped for ${table}:${recordId}:`,
        tombErr,
      );
    }
  }

  return { deleted: true, logged };
};

export const delete_data_from_supabase = async (
  deletions: Partial<FlatData>,
  user: User,
  effective_user_id?: string,
  options?: { supabaseClient?: any; knownRequesterProfile?: any },
): Promise<DeleteDataResult> => {
  const supabase = options?.supabaseClient || get_supabase_client();
  if (!supabase) throw new Error("Supabase client not available.");
  const hasRpcSupport = typeof supabase.rpc === "function";
  if (!hasRpcSupport && typeof supabase.from !== "function") {
    throw new Error("Supabase client does not support RPC or query execution.");
  }
  let useLegacyFallback = !hasRpcSupport;
  let loggedFallbackNotice = false;

  let profile: any =
    options?.knownRequesterProfile && options.knownRequesterProfile.id === user.id
      ? options.knownRequesterProfile
      : null;
  if (!profile) {
    const { data: fetchedProfile } = await supabase
      .from("profiles")
      .select("id, full_name, role, lawyer_id, permissions, is_approved, is_active")
      .eq("id", user.id)
      .maybeSingle();
    profile = fetchedProfile;
  }

  const is_admin_user = profile?.role === "admin";
  if (!is_admin_user && effective_user_id) {
    const allowedOfficeId = profile?.lawyer_id || user.id;
    if (effective_user_id !== user.id && effective_user_id !== allowedOfficeId) {
      throw new Error("غير مصرح بحذف سجلات مكتب آخر.");
    }
  }

  const requesterPerms = normalizePermissions(profile?.permissions, profile);
  const isAssistant = !is_admin_user && isAssistantProfile(profile);
  if (isAssistant && !canAssistantAccessOffice(profile, requesterPerms)) {
    throw new Error("غير مصرح بتنفيذ الحذف قبل موافقة مدير المكتب وتحديد الصلاحيات.");
  }

  const max_retries = 3;
  const deletion_order: (keyof FlatData)[] = [
    "case_documents",
    "invoice_items",
    "sessions",
    "stages",
    "cases",
    "invoices",
    "admin_tasks",
    "appointments",
    "accounting_entries",
    "assistants",
    "clients",
    "site_finances",
    "voice_task_recipients",
    "voice_tasks",
    "profiles",
  ];

  const user_id_to_use =
    is_admin_user && effective_user_id
      ? effective_user_id
      : profile?.lawyer_id || user.id;

  const confirmedByTable: Partial<Record<keyof FlatData, string[]>> = {};
  const failedByTable: Partial<Record<keyof FlatData, Array<{ id: string; error: string }>>> = {};
  const results: DeleteSyncRecordResult[] = [];
  let firstError: any = null;

  const isAssistantTableDeleteAllowed = (table: keyof FlatData): boolean => {
    if (!isAssistant) return true;
    switch (table) {
      case "admin_tasks":
        return Boolean(requesterPerms.can_delete_admin_task);
      case "sessions":
        return Boolean(requesterPerms.can_delete_session);
      case "clients":
        return Boolean(requesterPerms.can_delete_client);
      case "cases":
      case "stages":
        return Boolean(requesterPerms.can_delete_case && requesterPerms.can_view_clients);
      case "case_documents":
        return Boolean(requesterPerms.can_delete_document);
      case "accounting_entries":
        return Boolean(requesterPerms.can_delete_financial_entry);
      case "invoices":
      case "invoice_items":
        return Boolean(requesterPerms.can_manage_invoices);
      case "appointments":
        return Boolean(
          requesterPerms.can_view_agenda && requesterPerms.can_delete_admin_task,
        );
      case "voice_tasks":
      case "voice_task_recipients":
        return true;
      case "assistants":
      case "site_finances":
      case "profiles":
      default:
        return false;
    }
  };

  for (const table of deletion_order) {
    const items_to_delete = (deletions as any)[table];
    if (!items_to_delete || items_to_delete.length === 0) continue;

    if (!isAssistantTableDeleteAllowed(table)) {
      const msg = `ليس لديك صلاحية حذف سجلات جدول ${table}.`;
      failedByTable[table] = items_to_delete.map((it: any) => ({
        id: String(it?.[table === "assistants" ? "name" : "id"] ?? ""),
        error: msg,
      }));
      if (!firstError) firstError = new Error(msg);
      continue;
    }

    const primary_key_column = table === "assistants" ? "name" : "id";
    const filtered_items_to_delete =
      isAssistant &&
      (table === "admin_tasks" || table === "sessions") &&
      requesterPerms.only_assigned_tasks_and_sessions
        ? items_to_delete.filter((item: any) => {
            // If assignee metadata is unavailable on tombstone ID only, delegate check to SQL RPC
            if (item?.assignee === undefined && item?.assignee_id === undefined) {
              return true;
            }
            return canAccessSpecificRecord({
              table: table as "admin_tasks" | "sessions",
              record: item,
              permissions: requesterPerms,
              profile,
              expectedOfficeOwnerId: user_id_to_use,
            });
          })
        : items_to_delete;

    if (filtered_items_to_delete.length === 0) continue;
    const ids: string[] = Array.from(
      new Set<string>(
        filtered_items_to_delete
          .map((i: any) => String(i?.[primary_key_column] ?? "").trim())
          .filter(Boolean),
      ),
    );

    for (const recordId of ids) {
      let attempt = 0;
      let recordSucceeded = false;
      let lastRecordErr: any = null;

      while (attempt < max_retries) {
        try {
          if (!useLegacyFallback) {
            const { data: rpcData, error: rpcError } = await supabase.rpc(
              "atomic_delete_sync_record",
              {
                p_table_name: table,
                p_record_id: recordId,
                p_user_id: user_id_to_use,
              },
            );

            if (rpcError) {
              if (isMissingRpcFunctionError(rpcError, "atomic_delete_sync_record")) {
                useLegacyFallback = true;
                if (!loggedFallbackNotice) {
                  loggedFallbackNotice = true;
                  console.warn(
                    "atomic_delete_sync_record RPC not found in schema cache; falling back to direct table delete + sync_deletions.",
                    rpcError,
                  );
                }
              } else {
                throw rpcError;
              }
            } else {
              const parsedSuccess =
                rpcData === true ||
                (rpcData && typeof rpcData === "object" && rpcData.success === true);

              if (!parsedSuccess) {
                const reason =
                  rpcData && typeof rpcData === "object" && rpcData.reason
                    ? String(rpcData.reason)
                    : `atomic_delete_sync_record returned failure for ${table}:${recordId}`;
                throw new Error(reason);
              }

              if (!confirmedByTable[table]) confirmedByTable[table] = [];
              confirmedByTable[table]!.push(recordId);
              results.push({
                table,
                recordId,
                success: true,
                deleted:
                  typeof rpcData === "object" ? Boolean(rpcData.deleted) : true,
                logged:
                  typeof rpcData === "object" ? Boolean(rpcData.logged) : true,
                alreadyDeleted:
                  typeof rpcData === "object"
                    ? Boolean(rpcData.already_deleted)
                    : false,
                reason:
                  typeof rpcData === "object" && rpcData.reason
                    ? String(rpcData.reason)
                    : undefined,
              });
              recordSucceeded = true;
              break;
            }
          }

          // Fallback path when atomic_delete_sync_record has not yet been deployed to Supabase
          const legacyRes = await executeLegacyTableDelete(
            supabase,
            table,
            primary_key_column,
            recordId,
            user_id_to_use,
          );
          if (!confirmedByTable[table]) confirmedByTable[table] = [];
          confirmedByTable[table]!.push(recordId);
          results.push({
            table,
            recordId,
            success: true,
            deleted: legacyRes.deleted,
            logged: legacyRes.logged,
            alreadyDeleted: false,
            reason: "legacy_direct_delete_fallback",
          });
          recordSucceeded = true;
          break;
        } catch (err: any) {
          lastRecordErr = err;
          const message = String(err?.message || "").toLowerCase();
          const code = String(err?.code || "").toUpperCase();
          const isMissingOptionalTable =
            (code === "42P01" ||
              code === "PGRST205" ||
              (message.includes("could not find the table") &&
                message.includes("schema cache"))) &&
            (table === "voice_tasks" ||
              table === "voice_task_recipients" ||
              table === "site_finances");

          if (isMissingOptionalTable) {
            if (!confirmedByTable[table]) confirmedByTable[table] = [];
            confirmedByTable[table]!.push(recordId);
            results.push({
              table,
              recordId,
              success: true,
              deleted: false,
              logged: false,
              reason: "optional_table_missing",
            });
            recordSucceeded = true;
            break;
          }

          const isRetryable =
            message.includes("abort") ||
            message.includes("lock") ||
            message.includes("failed to fetch") ||
            message.includes("network") ||
            message.includes("timeout");

          if (isRetryable && attempt < max_retries - 1) {
            attempt++;
            console.warn(
              `atomic_delete_sync_record ${table}:${recordId} attempt ${attempt} failed: ${message}. Retrying...`,
            );
            await new Promise((resolve) =>
              setTimeout(resolve, calculateBackoffWithJitter(attempt)),
            );
            continue;
          }
          break;
        }
      }

      if (!recordSucceeded) {
        const errMsg =
          lastRecordErr?.message || `فشل الحذف الذري للسجل ${table}:${recordId}`;
        if (!failedByTable[table]) failedByTable[table] = [];
        failedByTable[table]!.push({ id: recordId, error: errMsg });
        results.push({
          table,
          recordId,
          success: false,
          deleted: false,
          logged: false,
          reason: errMsg,
        });
        if (!firstError) {
          firstError = lastRecordErr || new Error(errMsg);
        }
      }
    }
  }

  if (firstError) {
    const errWithMeta: any =
      firstError instanceof Error
        ? firstError
        : new Error(String(firstError?.message || firstError));
    errWithMeta.partialResult = {
      confirmedByTable,
      failedByTable,
      results,
    } satisfies DeleteDataResult;
    throw errWithMeta;
  }

  return {
    confirmedByTable,
    failedByTable,
    results,
  };
};

export const ensureVoiceTasksBucket = async (supabase: any) => {
  try {
    const { data: buckets } = await supabase.storage.listBuckets();
    const exists = buckets?.some(
      (b: any) => b.name === "voice_tasks" || b.id === "voice_tasks",
    );
    if (!exists) {
      await supabase.storage.createBucket("voice_tasks", { public: true });
    }
  } catch (e) {
    console.warn("Notice: ensureVoiceTasksBucket:", e);
  }
};

export const upsert_data_to_supabase = async (
  data: Partial<FlatData>,
  user: User,
  effective_user_id?: string,
  options?: { supabaseClient?: any; knownRequesterProfile?: any },
) => {
  const supabase = options?.supabaseClient || get_supabase_client();
  if (!supabase) throw new Error("Supabase client not available.");

  // Reuse verified requester profile from sync cycle when available to avoid extra round-trip
  let profile: any =
    options?.knownRequesterProfile && options.knownRequesterProfile.id === user.id
      ? options.knownRequesterProfile
      : null;
  if (!profile) {
    const { data: fetchedProfile, error: profile_error } = await supabase
      .from("profiles")
      .select("id, full_name, lawyer_id, role, permissions, is_approved, is_active")
      .eq("id", user.id)
      .maybeSingle();
    if (profile_error) throw profile_error;
    profile = fetchedProfile;
  }

  const is_admin_user = profile?.role === "admin";
  if (!is_admin_user && effective_user_id) {
    const allowedOfficeId = profile?.lawyer_id || user.id;
    if (effective_user_id !== user.id && effective_user_id !== allowedOfficeId) {
      throw new Error("غير مصرح بحفظ سجلات لمكتب آخر.");
    }
  }

  // Priority: 1. effective_user_id (if admin), 2. lawyer_id (if assistant), 3. user.id
  const user_id_to_use =
    is_admin_user && effective_user_id
      ? effective_user_id
      : profile?.lawyer_id || user.id;

  if (!is_admin_user && isAssistantProfile(profile)) {
    const requesterPerms = normalizePermissions(profile?.permissions, profile);
    if (!canAssistantAccessOffice(profile, requesterPerms)) {
      throw new Error("غير مصرح بحفظ البيانات قبل موافقة مدير المكتب وتحديد الصلاحيات.");
    }
    data = enforceVisibilityOnFlatData(
      data,
      requesterPerms,
      profile,
      user_id_to_use,
    );
  }

  const DESIGNATED_ADMIN_EMAILS = [
    "nahwiabdo@gmail.com",
    "avocat.nahwi@gmail.com",
    "sy963958932922@email.com",
  ];
  const is_admin_frontend =
    DESIGNATED_ADMIN_EMAILS.includes(user.email || "") || is_admin_user;

  const needsVoiceBucket =
    (data.voice_tasks?.length || 0) > 0 ||
    (data.admin_tasks || []).some(
      (t: any) =>
        typeof t?.audio_url === "string" &&
        t.audio_url.startsWith("data:audio/"),
    );
  if (needsVoiceBucket) {
    await ensureVoiceTasksBucket(supabase);
  }

  // Upload any local Base64 audio recordings to Supabase Storage before preparing payload
  if (data.admin_tasks && data.admin_tasks.length > 0) {
    for (let i = 0; i < data.admin_tasks.length; i++) {
      const t = data.admin_tasks[i] as any;
      if (
        t.audio_url &&
        typeof t.audio_url === "string" &&
        t.audio_url.startsWith("data:audio/")
      ) {
        try {
          const res = await fetch(t.audio_url);
          const blob = await res.blob();
          const fileName = `${user_id_to_use}/task_audio_${t.id}.webm`;
          const { error: uploadErr } = await supabase.storage
            .from("voice_tasks")
            .upload(fileName, blob, { contentType: "audio/webm", upsert: true });
          if (!uploadErr) {
            const { data: pubData } = supabase.storage
              .from("voice_tasks")
              .getPublicUrl(fileName);
            if (pubData?.publicUrl) {
              t.audio_url = pubData.publicUrl;
            }
          }
        } catch (e) {
          console.warn("Could not upload task audio blob to storage, fallback to embedded:", e);
        }
      }
    }
  }

  const data_to_upsert = {
    clients: data.clients?.map((client) => ({
      id: client.id,
      name: client.name,
      contact_info: client.contact_info,
      updated_at: client.updated_at,
      user_id: client.user_id || user_id_to_use,
    })),
    cases: data.cases?.map((case_item) => ({
      id: case_item.id,
      subject: case_item.subject,
      client_name: case_item.client_name,
      opponent_name: case_item.opponent_name,
      fee_agreement: case_item.fee_agreement,
      status: case_item.status,
      tasks: case_item.tasks || [],
      notes: case_item.notes || [],
      updated_at: case_item.updated_at,
      client_id: case_item.client_id,
      user_id: case_item.user_id || user_id_to_use,
    })),
    stages: data.stages?.map((stage) => ({
      id: stage.id,
      court: stage.court,
      case_number: stage.case_number,
      stage_year: stage.stage_year ?? null,
      previous_stage_id: stage.previous_stage_id ?? null,
      first_session_date: stage.first_session_date,
      decision_date: stage.decision_date,
      decision_number: stage.decision_number,
      decision_summary: stage.decision_summary,
      decision_notes: stage.decision_notes,
      updated_at: stage.updated_at,
      case_id: stage.case_id,
      user_id: stage.user_id || user_id_to_use,
    })),
    sessions: data.sessions?.map((s: any) => ({
      id: s.id,
      court: s.court || "",
      case_number: s.case_number || "",
      date: s.date,
      client_name: s.client_name || "",
      opponent_name: s.opponent_name || "",
      postponement_reason: s.postponement_reason || null,
      next_postponement_reason: s.next_postponement_reason || null,
      is_postponed: Boolean(s.is_postponed),
      next_session_date: s.next_session_date || null,
      assignee: s.assignee || null,
      stage_id: s.stage_id,
      stage_decision_date: s.stage_decision_date || null,
      updated_at: s.updated_at,
      user_id: s.user_id || user_id_to_use,
    })),
    admin_tasks: data.admin_tasks?.map((task: any) => {
      let taskText = task.task || "";
      let taskAudio = task.audio_url;
      let taskImg = task.image_url;
      let isVoice = !!task.is_voice_task;
      let hasNoDueDate = false;
      let dueDate = task.due_date;

      // Extract existing embedded tags if present
      if (taskText.includes("<!--NO_DUE_DATE-->")) {
        hasNoDueDate = true;
      }
      if (taskText.includes("<!--VOICE_TASK-->")) {
        isVoice = true;
      }
      if (!taskAudio && taskText.includes("<!--AUDIO:")) {
        const m = taskText.match(/<!--AUDIO:([\s\S]*?)-->/);
        if (m) taskAudio = m[1];
      }
      if (!taskImg && taskText.includes("<!--IMG:")) {
        const m = taskText.match(/<!--IMG:([\s\S]*?)-->/);
        if (m) taskImg = m[1];
      }

      // Strip existing tags to re-embed cleanly
      taskText = taskText
        .replace(/<!--NO_DUE_DATE-->/g, "")
        .replace(/<!--VOICE_TASK-->/g, "")
        .replace(/<!--IMG:[\s\S]*?-->/g, "")
        .replace(/<!--AUDIO:[\s\S]*?-->/g, "")
        .trim();

      // Determine valid ISO due_date for PostgreSQL NOT NULL constraint
      if (!dueDate || dueDate.trim?.() === "" || hasNoDueDate) {
        hasNoDueDate = true;
        dueDate = task.updated_at || new Date().toISOString();
      } else {
        try {
          const d = new Date(dueDate);
          if (isNaN(d.getTime())) {
            hasNoDueDate = true;
            dueDate = task.updated_at || new Date().toISOString();
          } else {
            dueDate = d.toISOString();
          }
        } catch {
          hasNoDueDate = true;
          dueDate = task.updated_at || new Date().toISOString();
        }
      }

      // Re-embed metadata tags
      if (hasNoDueDate) {
        taskText = `${taskText}\n<!--NO_DUE_DATE-->`;
      }
      if (isVoice) {
        taskText = `${taskText}\n<!--VOICE_TASK-->`;
      }
      if (taskAudio) {
        taskText = `${taskText}\n<!--AUDIO:${taskAudio}-->`;
      }
      if (taskImg) {
        taskText = `${taskText}\n<!--IMG:${taskImg}-->`;
      }

      if (!taskText.trim()) {
        taskText = taskAudio ? "مهمة صوتية" : (taskImg ? "مهمة مصورة" : "مهمة إدارية");
      }

      return {
        id: task.id,
        task: taskText,
        due_date: dueDate,
        completed: Boolean(task.completed),
        importance: task.importance || "normal",
        assignee: task.assignee || "بدون تخصيص",
        location: task.location || "غير محدد",
        image_url: taskImg,
        audio_url: taskAudio,
        is_voice_task: isVoice,
        has_no_due_date: hasNoDueDate,
        updated_at: task.updated_at || new Date().toISOString(),
        order_index: task.order_index ?? 0,
        task_type: task.task_type || "admin",
        user_id: task.user_id || user_id_to_use,
      };
    }),
    appointments: data.appointments?.map((apt: any) => ({
      id: apt.id,
      title: encodeAppointmentTitleWithMetadata(apt),
      time: apt.time,
      date: apt.date,
      importance: apt.importance,
      completed: apt.completed,
      notified: apt.notified,
      reminder_time_in_minutes: apt.reminder_time_in_minutes,
      assignee: apt.assignee,
      updated_at: apt.updated_at,
      user_id: apt.user_id || user_id_to_use,
    })),
    accounting_entries: data.accounting_entries?.map((entry: any) => ({
      id: entry.id,
      type: entry.type,
      amount: entry.amount,
      date: entry.date,
      description: entry.description,
      client_id: entry.client_id,
      case_id: entry.case_id,
      client_name: entry.client_name,
      updated_at: entry.updated_at,
      user_id: entry.user_id || user_id_to_use,
    })),
    assistants: data.assistants?.map((item: any) => ({
      name: item.name,
      user_id: item.user_id || user_id_to_use,
      ...(item.updated_at ? { updated_at: item.updated_at } : {}),
    })),
    invoices: data.invoices?.map((inv) => ({
      id: inv.id,
      client_id: inv.client_id,
      client_name: inv.client_name,
      case_id: inv.case_id,
      case_subject: inv.case_subject,
      issue_date: inv.issue_date,
      due_date: inv.due_date,
      tax_rate: inv.tax_rate,
      discount: inv.discount,
      status: inv.status,
      notes: inv.notes,
      updated_at: inv.updated_at,
      user_id: inv.user_id || user_id_to_use,
    })),
    invoice_items: data.invoice_items?.map((item: any) => ({
      id: item.id,
      invoice_id: item.invoice_id,
      description: item.description,
      amount: item.amount,
      updated_at: item.updated_at,
      user_id: item.user_id || user_id_to_use,
    })),
    case_documents: data.case_documents?.map((doc: any) => ({
      id: doc.id,
      case_id: doc.case_id,
      name: doc.name,
      type: doc.type,
      size: doc.size,
      added_at: doc.added_at,
      storage_path: doc.storage_path,
      updated_at: doc.updated_at,
      user_id: doc.user_id || user_id_to_use,
    })),
    profiles: data.profiles?.map((profile: any) => ({
      id: profile.id,
      full_name: profile.full_name,
      mobile_number: profile.mobile_number,
      is_approved: profile.is_approved,
      is_active: profile.is_active,
      mobile_verified: profile.mobile_verified,
      phone_verified_at: profile.phone_verified_at,
      trial_used: profile.trial_used,
      trial_started_at: profile.trial_started_at,
      trial_ends_at: profile.trial_ends_at,
      subscription_start_date: profile.subscription_start_date,
      subscription_end_date: profile.subscription_end_date,
      subscription_package_id: profile.subscription_package_id,
      requested_subscription_package_id:
        profile.requested_subscription_package_id,
      subscription_phase: profile.subscription_phase,
      subscription_status: profile.subscription_status,
      subscription_account_limit: profile.subscription_account_limit,
      subscription_requested_at: profile.subscription_requested_at,
      subscription_approved_at: profile.subscription_approved_at,
      subscription_rejection_reason: profile.subscription_rejection_reason,
      paid_subscription_requested_at: profile.paid_subscription_requested_at,
      paid_subscription_request_status:
        profile.paid_subscription_request_status,
      renewal_requested_at: profile.renewal_requested_at,
      role:
        DESIGNATED_ADMIN_EMAILS.includes(user.email || "") &&
        profile.id === user.id
          ? "admin"
          : profile.role,
      permissions: profile.permissions,
      lawyer_id: profile.lawyer_id,
      admin_tasks_layout: profile.admin_tasks_layout,
      created_at: profile.created_at,
      updated_at: profile.updated_at,
    })),
    site_finances: data.site_finances?.map((finance: any) => ({
      id: finance.id,
      type: finance.type,
      payment_date: finance.payment_date,
      amount: finance.amount,
      description: finance.description,
      payment_method: finance.payment_method,
      category: finance.category,
      user_id: finance.user_id || user_id_to_use,
      updated_at: finance.updated_at,
    })),
    voice_tasks: data.voice_tasks?.map((vt: any) => ({
      id: vt.id,
      sender_id: vt.sender_id || user_id_to_use,
      title: vt.title,
      storage_path: vt.storage_path,
      created_at: vt.created_at || new Date().toISOString(),
      updated_at: vt.updated_at || new Date().toISOString(),
    })),
    voice_task_recipients: data.voice_task_recipients?.map((vtr: any) => ({
      id: vtr.id,
      voice_task_id: vtr.voice_task_id,
      recipient_id: vtr.recipient_id,
      status: vtr.status || "pending",
      updated_at: vtr.updated_at || new Date().toISOString(),
    })),
  };

  const cleanRecordForSchemaMismatch = (rec: any, errorMessage: string) => {
    const cleaned = { ...rec };
    const lowerMsg = errorMessage.toLowerCase();

    // Extract field names from quotes in error messages like "could not find the 'case_id' column"
    const extractedFields = new Set<string>();
    const matches = errorMessage.match(/['"`]([a-zA-Z0-9_]+)['"`]/g);
    if (matches) {
      matches.forEach((m) => {
        const fieldName = m.replace(/['"`]/g, "").trim();
        if (fieldName && fieldName !== "admin_tasks" && fieldName !== "public") {
          extractedFields.add(fieldName.toLowerCase());
        }
      });
    }

    if (
      (extractedFields.has("image_url") || lowerMsg.includes("image_url")) &&
      cleaned.image_url
    ) {
      let taskText = cleaned.task || "";
      if (!taskText.includes("<!--IMG:")) {
        cleaned.task = `${taskText}\n<!--IMG:${cleaned.image_url}-->`;
      }
    }

    if (
      (extractedFields.has("audio_url") || lowerMsg.includes("audio_url")) &&
      cleaned.audio_url
    ) {
      let taskText = cleaned.task || "";
      if (!taskText.includes("<!--AUDIO:")) {
        cleaned.task = `${taskText}\n<!--AUDIO:${cleaned.audio_url}-->`;
      }
    }

    if (
      extractedFields.has("is_voice_task") ||
      lowerMsg.includes("is_voice_task") ||
      cleaned.is_voice_task !== undefined
    ) {
      if (cleaned.is_voice_task) {
        let taskText = cleaned.task || "";
        if (!taskText.includes("<!--VOICE_TASK-->")) {
          cleaned.task = `${taskText}\n<!--VOICE_TASK-->`;
        }
      }
      delete cleaned.is_voice_task;
      delete cleaned.has_no_due_date;
      extractedFields.delete("is_voice_task");
    }

    if (
      lowerMsg.includes("due_date") &&
      (lowerMsg.includes("not-null") ||
        lowerMsg.includes("violates not-null constraint") ||
        lowerMsg.includes("invalid input syntax") ||
        !cleaned.due_date)
    ) {
      let taskText = cleaned.task || "";
      if (!taskText.includes("<!--NO_DUE_DATE-->")) {
        cleaned.task = `${taskText}\n<!--NO_DUE_DATE-->`;
      }
      cleaned.due_date = cleaned.updated_at || new Date().toISOString();
      extractedFields.delete("due_date");
    }

    for (const key of Object.keys(cleaned)) {
      const keyLower = key.toLowerCase();
      // Protect critical Postgres columns from being accidentally deleted during retries
      if (
        keyLower === "id" ||
        keyLower === "user_id" ||
        keyLower === "task" ||
        keyLower === "due_date"
      ) {
        continue;
      }
      const isMissingField =
        extractedFields.has(keyLower) ||
        lowerMsg.includes(`'${keyLower}'`) ||
        lowerMsg.includes(`"${keyLower}"`) ||
        lowerMsg.includes(`\`${keyLower}\``) ||
        lowerMsg.includes(`column ${keyLower} `) ||
        lowerMsg.includes(`.${keyLower} `);

      if (isMissingField) {
        delete cleaned[key];
      }
    }
    return cleaned;
  };

  const CORE_SYNC_TABLES = new Set([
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
  ]);

  const upsert_table = async (
    table: string,
    records: any[] | undefined,
    on_conflict?: string,
  ) => {
    if (!records || records.length === 0) return [];

    const isCoreTable = CORE_SYNC_TABLES.has(table);
    const max_retries = 3;
    let attempt = 0;

    while (attempt < max_retries) {
      try {
        const { data: response_data, error } = await supabase
          .from(table)
          .upsert(records, { onConflict: on_conflict })
          .select();
        if (error) {
          const message = String(error.message || "").toLowerCase();

          // Fallback to one-by-one if any error occurs in a batch upsert
          if (records.length > 1) {
            console.warn(
              `Error in batch upsert for ${table}: ${error.message}. Attempting one-by-one fallback...`,
            );
            const successful_records: any[] = [];
            let firstPermanentError: any = null;
            for (const rec of records) {
              try {
                const { data: single_data, error: single_error } = await supabase
                  .from(table)
                  .upsert([rec], { onConflict: on_conflict })
                  .select();
                if (single_error) {
                  let current_rec = rec;
                  let current_err: any = single_error;
                  let recovered = false;

                  for (let col_retry = 0; col_retry < 5; col_retry++) {
                    const single_msg = String(current_err?.message || "").toLowerCase();
                    if (
                      single_msg.includes("column") ||
                      single_msg.includes("schema") ||
                      single_msg.includes("does not exist") ||
                      current_err?.code === "42703" ||
                      current_err?.code === "PGRST204"
                    ) {
                      current_rec = cleanRecordForSchemaMismatch(current_rec, single_msg);
                      const { data: retry_data, error: retry_error } = await supabase
                        .from(table)
                        .upsert([current_rec], { onConflict: on_conflict })
                        .select();
                      if (!retry_error) {
                        if (retry_data) successful_records.push(...retry_data);
                        recovered = true;
                        break;
                      }
                      current_err = retry_error;
                    } else {
                      break;
                    }
                  }

                  if (recovered) continue;

                  if (!firstPermanentError) firstPermanentError = current_err;
                  console.warn(
                    `Skipping invalid record in ${table} due to error:`,
                    current_err,
                  );
                } else if (single_data) {
                  successful_records.push(...single_data);
                }
              } catch (single_e) {
                if (!firstPermanentError) firstPermanentError = single_e;
                console.warn(`Error upserting record in ${table}:`, single_e);
              }
            }
            if (isCoreTable && firstPermanentError && successful_records.length < records.length) {
              const errMsg = firstPermanentError?.message || `فشل حفظ بعض السجلات في جدول ${table}`;
              const errObj: any = new Error(errMsg);
              errObj.table = table;
              errObj.partialTableRecords = successful_records;
              errObj.failedCount = records.length - successful_records.length;
              throw errObj;
            }
            return successful_records;
          }

          const is_missing_table_error =
            error.code === "42P01" ||
            (message.includes("relation") && message.includes("does not exist")) ||
            message.includes("does not exist");

          if (is_missing_table_error) {
            console.warn(
              `Table "${table}" does not exist in Supabase database during upsert error handling. Gracefully skipping.`
            );
            return [];
          }

          // If single record batch had a missing column or schema error
          let current_records = records;
          let current_batch_err: any = error;
          for (let col_retry = 0; col_retry < 5; col_retry++) {
            const batch_msg = String(current_batch_err?.message || "").toLowerCase();
            if (
              batch_msg.includes("column") ||
              batch_msg.includes("schema") ||
              batch_msg.includes("does not exist") ||
              current_batch_err?.code === "42703" ||
              current_batch_err?.code === "PGRST204"
            ) {
              current_records = current_records.map((r) =>
                cleanRecordForSchemaMismatch(r, batch_msg),
              );
              const { data: retry_data, error: retry_error } = await supabase
                .from(table)
                .upsert(current_records, { onConflict: on_conflict })
                .select();
              if (!retry_error) {
                return retry_data || [];
              }
              current_batch_err = retry_error;
            } else {
              break;
            }
          }

          const finalErrMsg = String(current_batch_err?.message || message || "").toLowerCase();
          if (
            finalErrMsg.includes("abort") ||
            finalErrMsg.includes("lock") ||
            finalErrMsg.includes("failed to fetch")
          ) {
            if (attempt < max_retries - 1) {
              attempt++;
              console.warn(
                `upsert_table ${table} attempt ${attempt} failed: ${finalErrMsg}. Retrying...`,
              );
              await new Promise((resolve) =>
                setTimeout(resolve, 500 * attempt + Math.random() * 500),
              );
              continue;
            }
          }
          if (isCoreTable) {
            const errObj: any = new Error(current_batch_err?.message || error.message);
            errObj.table = table;
            errObj.failedCount = records.length;
            throw errObj;
          }
          console.warn(
            `Non-retryable or permanent upsert error on table "${table}": ${message}. Gracefully skipping to prevent sync crash.`
          );
          return [];
        }
        return response_data || [];
      } catch (err: any) {
        if (err?.table === table) {
          throw err;
        }
        const message = String(err.message || "").toLowerCase();
        const is_missing_table_error =
          err.code === "42P01" ||
          (message.includes("relation") && message.includes("does not exist")) ||
          message.includes("does not exist");

        if (is_missing_table_error) {
          console.warn(
            `Table "${table}" does not exist in Supabase database during upsert catch block. Gracefully skipping.`
          );
          return [];
        }

        if (
          (message.includes("abort") ||
            message.includes("lock") ||
            message.includes("failed to fetch")) &&
          attempt < max_retries - 1
        ) {
          attempt++;
          await new Promise((resolve) =>
            setTimeout(resolve, 500 * attempt + Math.random() * 500),
          );
          continue;
        }
        if (isCoreTable) {
          const errObj: any = new Error(err?.message || `فشل رفع بيانات ${table}`);
          errObj.table = table;
          errObj.failedCount = records.length;
          throw errObj;
        }
        console.warn(
          `Non-retryable or permanent upsert error on table "${table}" in catch: ${message}. Gracefully skipping to prevent sync crash.`
        );
        return [];
      }
    }
    if (isCoreTable) {
      const errObj: any = new Error(`تعذر حفظ التعديلات في جدول ${table} بعد عدة محاولات.`);
      errObj.table = table;
      errObj.failedCount = records.length;
      throw errObj;
    }
    console.warn(`Failed to upsert to ${table} after multiple attempts. Gracefully skipping.`);
    return [];
  };

  const results: Partial<Record<keyof FlatData, any[]>> = {};
  const failedTables: Array<{ table: string; error: any; failedCount: number }> = [];

  const runTableUpsert = async (
    key: keyof FlatData,
    tableName: string,
    rows: any[] | undefined,
    onConflict?: string,
  ): Promise<any[]> => {
    try {
      const upserted = await upsert_table(tableName, rows, onConflict);
      results[key] = upserted;
      return upserted;
    } catch (err: any) {
      results[key] = Array.isArray(err?.partialTableRecords) ? err.partialTableRecords : [];
      failedTables.push({
        table: tableName,
        error: err,
        failedCount: Number(err?.failedCount || rows?.length || 0),
      });
      return results[key] || [];
    }
  };

  const profiles_to_update = (data_to_upsert.profiles || []).filter(
    (p) => p.id === user.id || is_admin_user,
  );
  if (profiles_to_update.length > 0) {
    const updatedProfiles: any[] = [];
    for (const p of profiles_to_update) {
      try {
        const updatePayload: Record<string, any> =
          is_admin_user
            ? {
                full_name: p.full_name,
                mobile_number: p.mobile_number,
                is_approved: p.is_approved,
                is_active: p.is_active,
                mobile_verified: p.mobile_verified,
                trial_used: p.trial_used,
                subscription_start_date: p.subscription_start_date,
                subscription_end_date: p.subscription_end_date,
                role: p.role,
                permissions: p.permissions,
                lawyer_id: p.lawyer_id,
                admin_tasks_layout: p.admin_tasks_layout,
                updated_at: p.updated_at || new Date().toISOString(),
              }
            : {
                full_name: p.full_name,
                admin_tasks_layout: p.admin_tasks_layout,
                updated_at: p.updated_at || new Date().toISOString(),
              };
        const { data: profData, error: profErr } = await supabase
          .from("profiles")
          .update(updatePayload)
          .eq("id", p.id)
          .select();
        if (profErr) {
          console.warn(
            `Skipped profile update during sync (${p.id}): ${profErr.message}`,
          );
        } else if (profData) {
          updatedProfiles.push(...profData);
        }
      } catch (profEx: any) {
        console.warn(
          `Exception updating profile during sync (${p.id}):`,
          profEx?.message || profEx,
        );
      }
    }
    results.profiles = updatedProfiles;
  } else {
    results.profiles = [];
  }
  await runTableUpsert(
    "assistants",
    "assistants",
    data_to_upsert.assistants,
    "name,user_id",
  );
  await runTableUpsert("clients", "clients", data_to_upsert.clients);
  await runTableUpsert("cases", "cases", data_to_upsert.cases);
  await runTableUpsert("stages", "stages", data_to_upsert.stages);
  await runTableUpsert("sessions", "sessions", data_to_upsert.sessions);
  await runTableUpsert("invoices", "invoices", data_to_upsert.invoices);
  await runTableUpsert(
    "invoice_items",
    "invoice_items",
    data_to_upsert.invoice_items,
  );
  await runTableUpsert(
    "case_documents",
    "case_documents",
    data_to_upsert.case_documents,
  );

  // Sanitize admin_tasks for Postgres schema (strictly only send valid Postgres columns)
  // because image, audio, no-due-date, and voice-task flags are safely embedded inside `task` text column
  const admin_tasks_for_postgres = (data_to_upsert.admin_tasks || []).map((t: any) => {
    let taskText = t.task || "";
    let dueDate = t.due_date;
    let hasNoDueDate = !!t.has_no_due_date || taskText.includes("<!--NO_DUE_DATE-->");
    let isVoice = !!t.is_voice_task || taskText.includes("<!--VOICE_TASK-->");

    if (!dueDate || dueDate.trim?.() === "" || hasNoDueDate) {
      hasNoDueDate = true;
      dueDate = t.updated_at || new Date().toISOString();
    } else {
      try {
        const d = new Date(dueDate);
        if (isNaN(d.getTime())) {
          hasNoDueDate = true;
          dueDate = t.updated_at || new Date().toISOString();
        } else {
          dueDate = d.toISOString();
        }
      } catch {
        hasNoDueDate = true;
        dueDate = t.updated_at || new Date().toISOString();
      }
    }

    if (hasNoDueDate && !taskText.includes("<!--NO_DUE_DATE-->")) {
      taskText = `${taskText}\n<!--NO_DUE_DATE-->`;
    }
    if (isVoice && !taskText.includes("<!--VOICE_TASK-->")) {
      taskText = `${taskText}\n<!--VOICE_TASK-->`;
    }

    // Only return columns that exist in the PostgreSQL table definition
    return {
      id: t.id,
      user_id: t.user_id || user_id_to_use,
      task: taskText,
      due_date: dueDate,
      completed: Boolean(t.completed),
      importance: t.importance || "normal",
      assignee: t.assignee || "بدون تخصيص",
      location: t.location || "غير محدد",
      order_index: t.order_index ?? 0,
      task_type: t.task_type || "admin",
      updated_at: t.updated_at || new Date().toISOString(),
    };
  });

  // Sequentialize the rest to avoid lock stealing
  const upserted_admin_tasks = await runTableUpsert(
    "admin_tasks",
    "admin_tasks",
    admin_tasks_for_postgres,
  );

  // Re-attach audio_url, image_url, and flags extracted from task column so the local app state gets them
  results.admin_tasks = (upserted_admin_tasks || []).map((t: any) => {
    let img = undefined;
    let audio = undefined;
    let isVoice = false;
    let hasNoDueDate = false;
    let text = t.task || "";

    if (text.includes("<!--NO_DUE_DATE-->")) {
      hasNoDueDate = true;
      text = text.replace(/<!--NO_DUE_DATE-->/g, "").trim();
    }
    if (text.includes("<!--VOICE_TASK-->")) {
      isVoice = true;
      text = text.replace(/<!--VOICE_TASK-->/g, "").trim();
    }
    if (text.includes("<!--IMG:")) {
      const m = text.match(/<!--IMG:([\s\S]*?)-->/);
      if (m) img = m[1];
      text = text.replace(/<!--IMG:[\s\S]*?-->/g, "").trim();
    }
    if (text.includes("<!--AUDIO:")) {
      const m = text.match(/<!--AUDIO:([\s\S]*?)-->/);
      if (m) audio = m[1];
      text = text.replace(/<!--AUDIO:[\s\S]*?-->/g, "").trim();
    }
    return {
      ...t,
      task: text,
      due_date: hasNoDueDate ? undefined : t.due_date,
      image_url: img,
      audio_url: audio,
      is_voice_task: isVoice || !!audio,
    };
  });
  const upserted_appointments = await runTableUpsert(
    "appointments",
    "appointments",
    data_to_upsert.appointments,
  );
  results.appointments = (upserted_appointments || []).map(
    decodeAppointmentMetadata,
  );
  await runTableUpsert(
    "accounting_entries",
    "accounting_entries",
    data_to_upsert.accounting_entries,
  );
  if (is_admin_frontend) {
    await runTableUpsert(
      "site_finances",
      "site_finances",
      data_to_upsert.site_finances,
    );
  } else {
    results.site_finances = [];
  }
  await runTableUpsert("voice_tasks", "voice_tasks", data_to_upsert.voice_tasks);
  await runTableUpsert(
    "voice_task_recipients",
    "voice_task_recipients",
    data_to_upsert.voice_task_recipients,
  );

  if (failedTables.length > 0) {
    const primaryErr = failedTables[0].error;
    const summaryMsg =
      failedTables.length === 1
        ? primaryErr?.message || `فشل رفع بيانات جدول ${failedTables[0].table}`
        : `فشل رفع بيانات ${failedTables.length} جداول (${failedTables.map((f) => f.table).join("، ")})`;
    const aggregateErr: any = new Error(summaryMsg);
    aggregateErr.table = failedTables[0].table;
    aggregateErr.failedTables = failedTables.map((f) => f.table);
    aggregateErr.partialResults = results;
    throw aggregateErr;
  }

  return results;
};

export const transform_remote_to_local = (remote: any): Partial<FlatData> => {
  if (!remote) return {};
  return {
    clients: remote.clients || [],
    cases: (remote.cases || []).map((c: any) => ({
      ...c,
      tasks: Array.isArray(c.tasks) ? c.tasks : [],
      notes: Array.isArray(c.notes) ? c.notes : [],
    })),
    stages: remote.stages || [],
    sessions: (remote.sessions || []).map((s: any) => ({
      ...s,
      is_postponed: Boolean(s.is_postponed),
    })),
    admin_tasks: (remote.admin_tasks || []).map((task: any) => {
      let img = task.image_url;
      let audio = task.audio_url;
      let isVoice = !!task.is_voice_task;
      let hasNoDueDate = false;
      let cleanTask = task.task || "";

      if (cleanTask.includes("<!--NO_DUE_DATE-->")) {
        hasNoDueDate = true;
        cleanTask = cleanTask.replace(/<!--NO_DUE_DATE-->/g, "").trim();
      }
      if (cleanTask.includes("<!--VOICE_TASK-->")) {
        isVoice = true;
        cleanTask = cleanTask.replace(/<!--VOICE_TASK-->/g, "").trim();
      }
      if (!img && cleanTask.includes("<!--IMG:")) {
        const match = cleanTask.match(/<!--IMG:([\s\S]*?)-->/);
        if (match) img = match[1];
      }
      if (cleanTask.includes("<!--IMG:")) {
        cleanTask = cleanTask.replace(/<!--IMG:[\s\S]*?-->/g, "").trim();
      }
      if (!audio && cleanTask.includes("<!--AUDIO:")) {
        const matchAudio = cleanTask.match(/<!--AUDIO:([\s\S]*?)-->/);
        if (matchAudio) audio = matchAudio[1];
      }
      if (cleanTask.includes("<!--AUDIO:")) {
        cleanTask = cleanTask.replace(/<!--AUDIO:[\s\S]*?-->/g, "").trim();
      }
      if (!cleanTask) {
        if (audio) cleanTask = "مهمة صوتية";
        else if (img) cleanTask = "مهمة مصورة";
      }
      return {
        ...task,
        task: cleanTask,
        due_date: hasNoDueDate ? undefined : task.due_date,
        image_url: img,
        audio_url: audio,
        is_voice_task: isVoice || !!audio,
        task_type: task.task_type || "admin",
      };
    }),
    appointments: (remote.appointments || []).map(decodeAppointmentMetadata),
    accounting_entries: remote.accounting_entries || [],
    assistants: (remote.assistants || []).map((a: any) => ({
      name: a.name,
      ...(a.user_id ? { user_id: a.user_id } : {}),
      ...(a.updated_at ? { updated_at: a.updated_at } : {}),
    })),
    invoices: remote.invoices || [],
    invoice_items: remote.invoice_items || [],
    case_documents: remote.case_documents || [],
    profiles: remote.profiles || [],
    site_finances: remote.site_finances || [],
    sync_deletions: remote.sync_deletions || [],
    voice_tasks: remote.voice_tasks || [],
    voice_task_recipients: remote.voice_task_recipients || [],
  };
};

export const fetch_guarded_record_from_supabase = async (
  table: "admin_tasks" | "sessions" | "clients" | "cases" | "stages",
  recordId: string,
) => {
  const supabase = get_supabase_client();
  if (!supabase) throw new Error("Supabase client not available.");

  const {
    data: { session },
  } = await supabase.auth.getSession();
  const currentUser = session?.user;
  if (!currentUser) {
    throw new Error("يجب تسجيل الدخول أولاً.");
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id, full_name, role, lawyer_id, permissions, is_approved, is_active")
    .eq("id", currentUser.id)
    .maybeSingle();
  if (profileError) throw profileError;

  const isAdminUser = profile?.role === "admin";
  const expectedOfficeOwnerId = profile?.lawyer_id || currentUser.id;

  if (!isAdminUser && isAssistantProfile(profile)) {
    const perms = normalizePermissions(profile?.permissions, profile);
    if (!canAssistantAccessOffice(profile, perms)) {
      throw new Error("غير مصرح بالوصول إلى بيانات المكتب قبل موافقة المدير وتحديد الصلاحيات.");
    }
  }

  let q = supabase.from(table).select("*").eq("id", recordId);
  if (!isAdminUser) {
    q = q.eq("user_id", expectedOfficeOwnerId);
  }
  const { data: record, error } = await q.maybeSingle();
  if (error) throw error;
  if (!record) {
    throw new Error("السجل غير موجود أو غير مصرح بالوصول إليه.");
  }

  if (!isAdminUser) {
    const perms = normalizePermissions(profile?.permissions, profile);
    const allowed = canAccessSpecificRecord({
      table,
      record,
      permissions: perms,
      profile,
      expectedOfficeOwnerId,
    });
    if (!allowed) {
      throw new Error("غير مصرح بالوصول إلى هذا السجل وفق صلاحيات المكتب المعتمدة.");
    }
  }

  return record;
};
