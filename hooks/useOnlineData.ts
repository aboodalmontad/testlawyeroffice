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
};

export const check_supabase_schema = async () => {
  const supabase = get_supabase_client();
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
): Promise<Partial<FlatData>> => {
  const supabase = get_supabase_client();
  if (!supabase) throw new Error("Supabase client not available.");

  // 1. Determine if the REQUESTER is an admin or restricted assistant
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const currentUser = session?.user;
  let is_admin_user = false;
  let lawyer_id: string | null = null;
  let requesterProfile: any = null;

  if (currentUser) {
    const { data: profile } = await supabase
      .from("profiles")
      .select("id, full_name, role, lawyer_id, permissions, is_approved, is_active")
      .eq("id", currentUser.id)
      .maybeSingle();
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

  const query = (table: string, all_user_ids?: string[]) => {
    let q = supabase.from(table).select("*");

    if (table === "profiles" && is_admin_user) {
      return q;
    }

    if (all_user_ids && all_user_ids.length > 0) {
      // Specific user backup (including assistants if applicable)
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
      // Not admin and no user_id? Use passed user_id, or lawyer_id if available (for assistants), otherwise currentUser.id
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
    return q;
  };

  const fetch_table = async (table: string, all_user_ids?: string[]) => {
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
    const PAGE_SIZE = 1000;
    let has_more = true;

    console.log(`Starting fetch for table: ${table}...`);

    while (has_more) {
      let table_attempt = 0;
      const table_max_retries = 3;
      let chunk: any[] = [];

      while (table_attempt < table_max_retries) {
        try {
          const res = await query(table, all_user_ids).range(
            from,
            from + PAGE_SIZE - 1,
          );
          if (res.error) throw res.error;
          chunk = res.data || [];
          break;
        } catch (err: any) {
          const message = String(err.message || "").toLowerCase();
          const is_missing_table_error =
            err.code === "42P01" ||
            (message.includes("relation") && message.includes("does not exist")) ||
            message.includes("does not exist");

          if (is_missing_table_error) {
            console.warn(
              `Table "${table}" does not exist in Supabase database. Gracefully skipping and returning empty array.`
            );
            return [];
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
              setTimeout(resolve, 300 * table_attempt + Math.random() * 300),
            );
            continue;
          }
          console.warn(
            `Non-retryable or permanent error fetching table "${table}": ${message}. Gracefully skipping to prevent sync crash.`
          );
          return [];
        }
      }

      all_data = [...all_data, ...chunk];
      console.log(
        `Fetched ${chunk.length} records from ${table} (Total: ${all_data.length})`,
      );

      if (chunk.length < PAGE_SIZE) {
        has_more = false;
      } else {
        from += PAGE_SIZE;
      }
    }

    if (all_data.length === 0 && from > 0) {
      // This case should be handled by the throw inside the loop,
      // but as a safety check:
      throw new Error(
        `Failed to fetch data from ${table} after multiple attempts.`,
      );
    }

    return all_data;
  };

  const max_retries = 2;
  let attempt = 0;

  while (attempt < max_retries) {
    try {
      // Ensure session is fresh before parallel calls to avoid lock stealing
      await supabase.auth.getSession();

      // Determine all relevant user IDs if a specific user_id is provided
      let all_user_ids: string[] | undefined = undefined;
      let all_profile_ids: string[] | undefined = undefined;
      if (user_id && !should_fetch_everything) {
        const { data: assistants } = await supabase
          .from("profiles")
          .select("id")
          .eq("lawyer_id", user_id);
        all_user_ids = [user_id, ...(assistants?.map((a) => a.id) || [])];
        all_profile_ids = [...all_user_ids];
        if (currentUser?.id && !all_profile_ids.includes(currentUser.id)) {
          all_profile_ids.push(currentUser.id);
        }
      }

      // Helper to fetch tables in small controlled batches (2 at a time) to prevent mobile/Android socket exhaustion
      const run_in_batches = async <T>(tasks: (() => Promise<T>)[], batch_size = 2): Promise<T[]> => {
        const results: T[] = [];
        for (let i = 0; i < tasks.length; i += batch_size) {
          const batch = tasks.slice(i, i + batch_size);
          const batch_results = await Promise.all(batch.map((fn) => fn()));
          results.push(...batch_results);
        }
        return results;
      };

      // Fetch tables in batches to maximize reliability on Android mobile devices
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
      ] = await run_in_batches([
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
        () => fetch_table("sync_deletions", all_user_ids),
        () => fetch_table("voice_tasks", all_user_ids),
        () => fetch_table("voice_task_recipients", all_user_ids),
      ], 5);

      // Profiles logic: If admin and no specific user request, fetch all.
      let profiles;
      if (all_profile_ids) {
        profiles = await fetch_table("profiles", all_profile_ids);
      } else if (should_fetch_everything) {
        profiles = await fetch_table("profiles");
      } else if (currentUser?.id) {
        let p_attempt = 0;
        const target_id = user_id || currentUser.id;
        while (p_attempt < 3) {
          try {
            const res = await supabase
              .from("profiles")
              .select("*")
              .or(`id.eq.${target_id},lawyer_id.eq.${target_id}`);
            if (res.error) {
              const fallbackRes = await supabase
                .from("profiles")
                .select("*")
                .eq("id", target_id);
              if (fallbackRes.error) throw fallbackRes.error;
              profiles = fallbackRes.data || [];
            } else {
              profiles = res.data || [];
            }
            break;
          } catch (err: any) {
            p_attempt++;
            if (p_attempt < 3) {
              await new Promise((resolve) =>
                setTimeout(resolve, 300 * p_attempt),
              );
              continue;
            }
            throw err;
          }
        }
      } else {
        profiles = await fetch_table("profiles");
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
        profiles: profiles || [],
        site_finances,
        sync_deletions,
        voice_tasks,
        voice_task_recipients,
      };

      if (enforceAssistantScope) {
        const officeOwnerId = lawyer_id || currentUser?.id;
        return enforceVisibilityOnFlatData(
          rawPayload,
          requesterPermissions,
          requesterProfile,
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
): Promise<SyncDeletion[]> => {
  const supabase = get_supabase_client();
  if (!supabase) return [];
  const thirty_days_ago = new Date(
    Date.now() - 30 * 24 * 60 * 60 * 1000,
  ).toISOString();

  const max_retries = 3;
  let attempt = 0;

  while (attempt < max_retries) {
    try {
      let target_user_ids: string[] = [];
      if (user_id) {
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
          assistants.forEach((a) => {
            if (!target_user_ids.includes(a.id)) target_user_ids.push(a.id);
          });
        }
      }

      let query = supabase.from("sync_deletions").select("*");
      if (target_user_ids.length > 0) {
        const filterStr =
          target_user_ids.map((id) => `user_id.eq.${id}`).join(",") +
          ",user_id.is.null";
        query = query.or(filterStr);
      }
      const { data, error } = await query
        .gte("deleted_at", thirty_days_ago)
        .order("deleted_at", { ascending: false })
        .limit(20000);

      if (error) {
        // Fallback query if gte fails on column type
        const fallback = await supabase
          .from("sync_deletions")
          .select("*")
          .order("id", { ascending: false })
          .limit(10000);
        if (!fallback.error && fallback.data) {
          return fallback.data;
        }
        const message = String(error.message || "").toLowerCase();
        if (
          message.includes("abort") ||
          message.includes("lock") ||
          message.includes("failed to fetch")
        ) {
          if (attempt < max_retries - 1) {
            attempt++;
            await new Promise((resolve) =>
              setTimeout(resolve, 500 * attempt + Math.random() * 500),
            );
            continue;
          }
        }
        console.warn("Fetch deletions error (non-fatal):", error.message);
        return [];
      }
      return data || [];
    } catch (err: any) {
      const message = String(err.message || "").toLowerCase();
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
      console.warn("Fetch deletions failed (non-fatal):", err);
      return [];
    }
  }
  return [];
};

export const delete_data_from_supabase = async (
  deletions: Partial<FlatData>,
  user: User,
  effective_user_id?: string,
) => {
  const supabase = get_supabase_client();
  if (!supabase) throw new Error("Supabase client not available.");

  const { data: profile } = await supabase
    .from("profiles")
    .select("id, full_name, role, lawyer_id, permissions, is_approved, is_active")
    .eq("id", user.id)
    .maybeSingle();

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

  for (const table of deletion_order) {
    const items_to_delete = (deletions as any)[table];
    if (items_to_delete && items_to_delete.length > 0) {
      if (isAssistant) {
        if (table === "admin_tasks" && !requesterPerms.can_delete_admin_task) continue;
        if (table === "sessions" && !requesterPerms.can_delete_session) continue;
        if (table === "clients" && !requesterPerms.can_delete_client) continue;
        if (table === "cases" && !requesterPerms.can_delete_case) continue;
      }

      const primary_key_column = table === "assistants" ? "name" : "id";
      const filtered_items_to_delete =
        isAssistant &&
        (table === "admin_tasks" || table === "sessions") &&
        requesterPerms.only_assigned_tasks_and_sessions
          ? items_to_delete.filter((item: any) =>
              canAccessSpecificRecord({
                table: table as "admin_tasks" | "sessions",
                record: item,
                permissions: requesterPerms,
                profile,
                expectedOfficeOwnerId: user_id_to_use,
              }),
            )
          : items_to_delete;

      if (filtered_items_to_delete.length === 0) continue;
      const ids = filtered_items_to_delete.map((i: any) => i[primary_key_column]);

      let attempt = 0;
      while (attempt < max_retries) {
        try {
          if (table !== "profiles") {
            const now = new Date().toISOString();
            const deletions_log: any[] = ids.map((id: string) => ({
              table_name: table,
              record_id: id,
              user_id: user_id_to_use,
              deleted_at: now,
            }));
            if (user?.id && user.id !== user_id_to_use) {
              ids.forEach((id: string) => {
                deletions_log.push({
                  table_name: table,
                  record_id: id,
                  user_id: user.id,
                  deleted_at: now,
                });
              });
            }
            const { error: log_error } = await supabase
              .from("sync_deletions")
              .insert(deletions_log);
            if (log_error) {
              console.warn(`[SyncDeletions Log] Non-fatal log warning for ${table}:`, log_error.message);
            }
          }
          let delQuery = supabase
            .from(table)
            .delete()
            .in(primary_key_column, ids);
          if (
            !is_admin_user &&
            table !== "profiles" &&
            table !== "voice_tasks" &&
            table !== "voice_task_recipients"
          ) {
            delQuery = delQuery.eq("user_id", user_id_to_use);
          }
          const { error } = await delQuery;
          if (error) throw error;
          break; // Success
        } catch (err: any) {
          const message = String(err.message || "").toLowerCase();
          const is_missing_table_error =
            err.code === "42P01" ||
            (message.includes("relation") && message.includes("does not exist")) ||
            message.includes("does not exist");

          if (is_missing_table_error) {
            console.warn(
              `Table "${table}" does not exist in Supabase database during deletion. Gracefully skipping.`
            );
            break; // Stop attempting for this table and skip gracefully
          }

          if (
            (message.includes("abort") ||
              message.includes("lock") ||
              message.includes("failed to fetch")) &&
            attempt < max_retries - 1
          ) {
            attempt++;
            console.warn(
              `delete_data_from_supabase ${table} attempt ${attempt} failed: ${message}. Retrying...`,
            );
            await new Promise((resolve) =>
              setTimeout(resolve, 500 * attempt + Math.random() * 500),
            );
            continue;
          }
          throw err;
        }
      }
    }
  }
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
) => {
  const supabase = get_supabase_client();
  if (!supabase) throw new Error("Supabase client not available.");

  // Fetch profile to determine the correct user_id (lawyer_id if assistant) and role
  const { data: profile, error: profile_error } = await supabase
    .from("profiles")
    .select("id, full_name, lawyer_id, role, permissions, is_approved, is_active")
    .eq("id", user.id)
    .maybeSingle();
  if (profile_error) throw profile_error;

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

  // Ensure public voice_tasks bucket exists in Supabase Storage
  await ensureVoiceTasksBucket(supabase);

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
      court: s.court,
      case_number: s.case_number,
      date: s.date,
      client_name: s.client_name,
      opponent_name: s.opponent_name,
      postponement_reason: s.postponement_reason,
      next_postponement_reason: s.next_postponement_reason,
      is_postponed: s.is_postponed,
      next_session_date: s.next_session_date,
      assignee: s.assignee,
      stage_id: s.stage_id,
      stage_decision_date: s.stage_decision_date,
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
      title: apt.title,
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
      trial_used: profile.trial_used,
      subscription_start_date: profile.subscription_start_date,
      subscription_end_date: profile.subscription_end_date,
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

  const upsert_table = async (
    table: string,
    records: any[] | undefined,
    on_conflict?: string,
  ) => {
    if (!records || records.length === 0) return [];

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

                  console.warn(
                    `Skipping invalid record in ${table} due to error:`,
                    current_err,
                  );
                } else if (single_data) {
                  successful_records.push(...single_data);
                }
              } catch (single_e) {
                console.warn(`Error upserting record in ${table}:`, single_e);
              }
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

          if (
            message.includes("abort") ||
            message.includes("lock") ||
            message.includes("failed to fetch")
          ) {
            if (attempt < max_retries - 1) {
              attempt++;
              console.warn(
                `upsert_table ${table} attempt ${attempt} failed: ${message}. Retrying...`,
              );
              await new Promise((resolve) =>
                setTimeout(resolve, 500 * attempt + Math.random() * 500),
              );
              continue;
            }
          }
          console.warn(
            `Non-retryable or permanent upsert error on table "${table}": ${message}. Gracefully skipping to prevent sync crash.`
          );
          return [];
        }
        return response_data || [];
      } catch (err: any) {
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
        console.warn(
          `Non-retryable or permanent upsert error on table "${table}" in catch: ${message}. Gracefully skipping to prevent sync crash.`
        );
        return [];
      }
    }
    console.warn(`Failed to upsert to ${table} after multiple attempts. Gracefully skipping.`);
    return [];
  };

  const results: Partial<Record<keyof FlatData, any[]>> = {};
  const profiles_to_upsert = (data_to_upsert.profiles || []).filter(
    (p) => p.id === user.id || is_admin_user,
  );
  results.profiles = await upsert_table("profiles", profiles_to_upsert);
  results.assistants = await upsert_table(
    "assistants",
    data_to_upsert.assistants,
    "name,user_id",
  );
  results.clients = await upsert_table("clients", data_to_upsert.clients);
  results.cases = await upsert_table("cases", data_to_upsert.cases);
  results.stages = await upsert_table("stages", data_to_upsert.stages);
  results.sessions = await upsert_table("sessions", data_to_upsert.sessions);
  results.invoices = await upsert_table("invoices", data_to_upsert.invoices);
  results.invoice_items = await upsert_table(
    "invoice_items",
    data_to_upsert.invoice_items,
  );
  results.case_documents = await upsert_table(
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
  const upserted_admin_tasks = await upsert_table(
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
  results.appointments = await upsert_table(
    "appointments",
    data_to_upsert.appointments,
  );
  results.accounting_entries = await upsert_table(
    "accounting_entries",
    data_to_upsert.accounting_entries,
  );
  if (is_admin_frontend) {
    results.site_finances = await upsert_table(
      "site_finances",
      data_to_upsert.site_finances,
    );
  } else {
    results.site_finances = [];
  }
  results.voice_tasks = await upsert_table(
    "voice_tasks",
    data_to_upsert.voice_tasks,
  );
  results.voice_task_recipients = await upsert_table(
    "voice_task_recipients",
    data_to_upsert.voice_task_recipients,
  );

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
    appointments: remote.appointments || [],
    accounting_entries: remote.accounting_entries || [],
    assistants: (remote.assistants || []).map((a: any) => ({ name: a.name })),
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
