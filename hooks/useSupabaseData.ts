import * as React from "react";
import { logActivity } from "../utils/auditLogger";
import {
  Client,
  Session,
  AdminTask,
  Appointment,
  AccountingEntry,
  Case,
  Stage,
  Invoice,
  InvoiceItem,
  CaseDocument,
  AppData,
  DeletedIds,
  get_initial_deleted_ids,
  Profile,
  SiteFinancialEntry,
  Permissions,
  default_permissions,
  AuditLogEntry,
} from "../types";
import {
  executeCaseRolloverInAppData,
  RolloverStageRequestItem,
} from "../utils/caseRolloverUtils";
import { useOnlineStatus } from "./useOnlineStatus";
import type { User } from "@supabase/supabase-js";
import {
  use_sync,
  cleanup_expired_cloud_documents,
  SyncStatus as SyncStatusType,
  SyncLogEntry,
  DirtyRecordMap,
  ManualSyncOptions,
  PullSyncOptions,
} from "./useSync";
import {
  clearSyncCursor,
  createRealtimeSyncScheduler,
  decideEventDrivenTrigger,
  getPendingDirtyQueueStorageKey,
  hasDirtyRecordsInMap,
  isDocumentExpiredForCloud,
  loadSyncCursor,
  mergeDirtyRecordMaps,
  RealtimeSyncScheduler,
  recordDocumentDeliveryReceipt,
  removeClearedDirtyRecords,
  SYNC_CONFIG,
} from "../utils/smartSync";
import { get_service_supabase_client, get_supabase_client } from "../supabaseClient";
import {
  cacheCloudDocumentRetentionSettings,
  CLOUD_RETENTION_SETTING_KEY,
  fetchCloudDocumentRetentionSettings,
  formatRetentionDaysArabic,
  parseCloudRetentionSettingValue,
} from "../utils/cloudRetentionSettings";
import { decodeAppointmentMetadata } from "../utils/appealReminderUtils";
import {
  canAssistantAccessOfficeWithSubscription,
  canLawyerManageAssistants,
} from "../utils/subscriptionUtils";
import {
  is_before_today,
  to_input_date_string,
  is_today,
} from "../utils/dateUtils";
import {
  enrichStageSessionsWithFollowUps,
  getMonotonicUpdatedAtIso,
  postponeSessionInAppData,
} from "../utils/syncSessionUtils";
import {
  getLocalDataSummaryForUser,
  getOfflineCredentialByUserId,
  requestPersistentStorage,
  saveLocalSnapshotTimestamp,
  updateOfflineProfileSnapshot,
  warmAppShellCache,
} from "../utils/offlineAuth";
import { generateId } from "../utils/idUtils";
import { RealtimeAlert } from "../components/RealtimeNotifier";
import {
  get_db,
  DATA_STORE_NAME,
  DELETED_IDS_STORE_NAME,
  DOCS_FILES_STORE_NAME,
} from "../utils/db";
import {
  BrowserFsaArchiveAdapter,
  IndexedDbArchiveStateStore,
  buildCaseArchiveFolderName,
  isEmbeddedIframe,
  isFileSystemAccessSupported,
  loadArchiveDirectoryHandle,
  runWithArchiveSyncLock,
} from "../utils/localArchiveAdapter";
import { runLocalArchiveSync } from "../utils/localArchiveSyncEngine";
import type {
  AppDocumentBridge,
  ArchiveSyncSummary,
} from "../utils/localArchiveTypes";
import {
  FULL_OWNER_PERMISSIONS,
  TasksAndSessionsViewMode,
  canAccessSpecificRecord,
  canAssistantAccessOffice,
  enforceVisibilityOnAppData,
  filterAdminTasksForUser,
  filterSessionsForUser,
  getTaskAndSessionVisibilityState,
  isAssistantAcceptedByLawyer,
  isAssistantProfile,
  mergeRegisteredAssistantsIntoDropdown,
  normalizePermissions,
  sanitizeClientsHierarchyForUser,
} from "../utils/visibilityControl";
import { fetch_guarded_record_from_supabase } from "./useOnlineData";

export type AutoArchiveSyncStatus =
  | "idle"
  | "syncing"
  | "synced"
  | "needs_permission"
  | "needs_confirmation"
  | "conflict"
  | "error"
  | "unsupported";

export const APP_DATA_KEY_PREFIX = "lawyerBusinessManagementData";
export const APP_VERSION = "28-12-2026";
export const get_app_data_key = (user_id: string | null) =>
  user_id ? `${APP_DATA_KEY_PREFIX}_${user_id}` : APP_DATA_KEY_PREFIX;

export type SyncStatus = SyncStatusType;
const default_assistants = ["بدون تخصيص"];

const get_initial_data = (): AppData => ({
  clients: [],
  admin_tasks: [],
  appointments: [],
  accounting_entries: [],
  invoices: [],
  assistants: [...default_assistants],
  documents: [],
  profiles: [],
  site_finances: [],
  audit_logs: [],
  voice_tasks: [],
  voice_task_recipients: [],
  stage_rollovers: [],
});

const migrate_data = (old_data: any): AppData => {
  if (!old_data) return get_initial_data();

  const migrate_session = (s: any): Session => {
    const {
      caseNumber: _cn,
      clientName: _cln,
      opponentName: _opn,
      postponementReason: _pr,
      nextPostponementReason: _npr,
      isPostponed: _ip,
      nextSessionDate: _nsd,
      stageId: _sid,
      stageDecisionDate: _sdd,
      updatedAt: _ua,
      userId: _uid,
      ...rest
    } = s || {};
    const resolvedNextSessionDate = s.next_session_date || s.nextSessionDate;
    return {
      ...rest,
      id: s.id,
      court: s.court || "",
      case_number: s.case_number || s.caseNumber || "",
      date: s.date || "",
      client_name: s.client_name || s.clientName || "",
      opponent_name: s.opponent_name || s.opponentName || "",
      postponement_reason: s.postponement_reason || s.postponementReason,
      next_postponement_reason:
        s.next_postponement_reason || s.nextPostponementReason,
      is_postponed:
        Boolean(s.is_postponed ?? s.isPostponed) ||
        Boolean(resolvedNextSessionDate),
      next_session_date: resolvedNextSessionDate,
      assignee: s.assignee,
      stage_id: s.stage_id || s.stageId,
      stage_decision_date: s.stage_decision_date || s.stageDecisionDate,
      updated_at: s.updated_at || s.updatedAt,
      user_id: s.user_id || s.userId,
    };
  };

  const migrate_stage = (st: any): Stage => {
    const rawStageYear = st.stage_year ?? st.stageYear;
    const parsedStageYear =
      typeof rawStageYear === "number"
        ? rawStageYear
        : rawStageYear !== undefined && rawStageYear !== null && rawStageYear !== ""
          ? Number(rawStageYear)
          : undefined;
    return {
      id: st.id,
      court: st.court || "",
      case_number: st.case_number || st.caseNumber || "",
      stage_year:
        parsedStageYear !== undefined && Number.isFinite(parsedStageYear)
          ? parsedStageYear
          : undefined,
      previous_stage_id: st.previous_stage_id || st.previousStageId || undefined,
      first_session_date: st.first_session_date || st.firstSessionDate,
      sessions: (st.sessions || []).map(migrate_session),
      decision_date: st.decision_date || st.decisionDate,
      decision_number: st.decision_number || st.decisionNumber,
      decision_summary: st.decision_summary || st.decisionSummary,
      decision_notes: st.decision_notes || st.decisionNotes,
      updated_at: st.updated_at || st.updatedAt,
      user_id: st.user_id || st.userId,
      case_id: st.case_id || st.caseId,
    };
  };

  const migrate_case = (c: any): Case => ({
    id: c.id,
    subject: c.subject || "",
    client_name: c.client_name || c.clientName || "",
    opponent_name: c.opponent_name || c.opponentName || "",
    stages: (c.stages || []).map(migrate_stage),
    tasks: (c.tasks || []).map((t: any) => {
      let img = t.image_url || t.imageUrl;
      let audio = t.audio_url || t.audioUrl;
      let cleanTask = t.task || "";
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
        id: t.id,
        task: cleanTask,
        due_date: t.due_date || t.dueDate || "",
        completed: Boolean(t.completed),
        importance: t.importance || "normal",
        assignee: t.assignee,
        image_url: img,
        audio_url: audio,
        updated_at: t.updated_at || t.updatedAt,
      };
    }),
    notes: c.notes || [],
    fee_agreement: c.fee_agreement || c.feeAgreement || "",
    status: c.status || "active",
    updated_at: c.updated_at || c.updatedAt,
    user_id: c.user_id || c.userId,
    client_id: c.client_id || c.clientId || "",
  });

  const migrate_client = (c: any): Client => ({
    id: c.id,
    name: c.name || "",
    contact_info: c.contact_info || "",
    cases: (c.cases || []).map(migrate_case),
    updated_at: c.updated_at || c.updatedAt,
    user_id: c.user_id || c.userId,
  });

  const migrate_task = (t: any): AdminTask => {
    let img = t.image_url || t.imageUrl;
    let audio = t.audio_url || t.audioUrl;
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
      id: t.id,
      user_id: t.user_id || t.userId,
      task: cleanTask,
      due_date: hasNoDueDate ? undefined : (t.due_date || t.dueDate || undefined),
      completed: Boolean(t.completed),
      importance: t.importance || "normal",
      assignee: t.assignee,
      location: t.location,
      image_url: img,
      audio_url: audio,
      is_voice_task: isVoice || !!audio,
      case_id: t.case_id || t.caseId,
      updated_at: t.updated_at || t.updatedAt,
      order_index: t.order_index ?? t.orderIndex,
      task_type: t.task_type || t.taskType || "admin",
    };
  };

  const migrate_appointment = (a: any): Appointment => {
    const decoded = decodeAppointmentMetadata(a || {});
    return {
      ...decoded,
      id: decoded.id,
      title: decoded.title || "",
      time: decoded.time || "",
      date: decoded.date || "",
      importance: decoded.importance || "normal",
      completed: Boolean(decoded.completed),
      notified: Boolean(decoded.notified),
      reminder_time_in_minutes:
        decoded.reminder_time_in_minutes ?? a?.reminderTimeInMinutes,
      assignee: decoded.assignee,
      updated_at: decoded.updated_at || a?.updatedAt,
      user_id: decoded.user_id || a?.userId,
    };
  };

  const migrate_accounting = (e: any): AccountingEntry => ({
    id: e.id,
    type: e.type || "income",
    amount: Number(e.amount || 0),
    date: e.date || "",
    description: e.description || "",
    client_id: e.client_id || e.clientId || "",
    case_id: e.case_id || e.caseId || "",
    client_name: e.client_name || e.clientName || "",
    updated_at: e.updated_at || e.updatedAt,
    user_id: e.user_id || e.userId,
  });

  const migrate_document = (d: any): CaseDocument => ({
    id: d.id,
    case_id: d.case_id || d.caseId || "",
    user_id: d.user_id || d.userId || "",
    name: d.name || "",
    type: d.type || "",
    size: Number(d.size || 0),
    added_at: d.added_at || d.addedAt || "",
    storage_path: d.storage_path || d.storagePath || "",
    local_state: d.local_state || d.localState || "synced",
    updated_at: d.updated_at || d.updatedAt,
  });

  const migrate_invoice_item = (i: any): InvoiceItem => ({
    id: i.id,
    invoice_id: i.invoice_id || i.invoiceId,
    description: i.description || "",
    amount: Number(i.amount || 0),
    updated_at: i.updated_at || i.updatedAt,
    user_id: i.user_id || i.userId,
  });

  const migrate_invoice = (i: any): Invoice => ({
    id: i.id,
    client_id: i.client_id || i.clientId || "",
    client_name: i.client_name || i.clientName || "",
    case_id: i.case_id || i.caseId,
    case_subject: i.case_subject || i.caseSubject,
    issue_date: i.issue_date || i.issueDate || "",
    due_date: i.due_date || i.dueDate || "",
    items: (i.items || []).map(migrate_invoice_item),
    tax_rate: Number(i.tax_rate || i.taxRate || 0),
    discount: Number(i.discount || 0),
    status: i.status || "draft",
    notes: i.notes,
    updated_at: i.updated_at || i.updatedAt,
    user_id: i.user_id || i.userId,
  });

  const migrate_profile = (p: any): Profile => ({
    id: p.id,
    full_name: p.full_name || p.fullName || "",
    mobile_number: p.mobile_number || p.mobileNumber || "",
    is_approved: Boolean(p.is_approved ?? p.isApproved),
    is_active: Boolean(p.is_active ?? p.isActive),
    mobile_verified: Boolean(p.mobile_verified ?? p.mobileVerified),
    phone_verified_at: p.phone_verified_at || p.phoneVerifiedAt || null,
    trial_used: Boolean(p.trial_used ?? p.trialUsed),
    trial_started_at: p.trial_started_at || p.trialStartedAt || null,
    trial_ends_at: p.trial_ends_at || p.trialEndsAt || null,
    subscription_start_date:
      p.subscription_start_date || p.subscriptionStartDate,
    subscription_end_date: p.subscription_end_date || p.subscriptionEndDate,
    subscription_package_id:
      p.subscription_package_id ?? p.subscriptionPackageId ?? null,
    requested_subscription_package_id:
      p.requested_subscription_package_id ??
      p.requestedSubscriptionPackageId ??
      null,
    subscription_phase: p.subscription_phase ?? p.subscriptionPhase ?? null,
    subscription_status: p.subscription_status ?? p.subscriptionStatus ?? null,
    subscription_account_limit:
      p.subscription_account_limit ?? p.subscriptionAccountLimit ?? null,
    subscription_requested_at:
      p.subscription_requested_at ?? p.subscriptionRequestedAt ?? null,
    subscription_approved_at:
      p.subscription_approved_at ?? p.subscriptionApprovedAt ?? null,
    subscription_rejection_reason:
      p.subscription_rejection_reason ?? p.subscriptionRejectionReason ?? null,
    paid_subscription_requested_at:
      p.paid_subscription_requested_at ??
      p.paidSubscriptionRequestedAt ??
      null,
    paid_subscription_request_status:
      p.paid_subscription_request_status ??
      p.paidSubscriptionRequestStatus ??
      null,
    renewal_requested_at:
      p.renewal_requested_at ?? p.renewalRequestedAt ?? null,
    role: p.role || "user",
    permissions: p.permissions,
    lawyer_id: p.lawyer_id || p.lawyerId,
    admin_tasks_layout:
      p.admin_tasks_layout || p.adminTasksLayout || "vertical",
    created_at: p.created_at || p.createdAt,
    updated_at: p.updated_at || p.updatedAt,
  });

  const migrate_site_finance = (f: any): SiteFinancialEntry => ({
    id: f.id,
    user_id: f.user_id || f.userId,
    type: f.type || "income",
    payment_date: f.payment_date || f.paymentDate || "",
    amount: Number(f.amount || 0),
    description: f.description,
    payment_method: f.payment_method || f.paymentMethod,
    category: f.category,
    updated_at: f.updated_at || f.updatedAt,
  });

  return {
    clients: (old_data.clients || []).map(migrate_client),
    admin_tasks: (old_data.admin_tasks || old_data.adminTasks || []).map(
      migrate_task,
    ),
    appointments: (old_data.appointments || []).map(migrate_appointment),
    accounting_entries: (
      old_data.accounting_entries ||
      old_data.accountingEntries ||
      []
    ).map(migrate_accounting),
    invoices: (old_data.invoices || []).map(migrate_invoice),
    assistants: Array.from(
      (old_data.assistants || [...default_assistants])
        .reduce((acc: Map<string, any>, a: any) => {
          const item =
            typeof a === "string"
              ? a
              : typeof a === "object" && a !== null
                ? a
                : "بدون اسم";
          const name = typeof item === "string" ? item : String(item.name || "بدون اسم");
          const existing = acc.get(name);
          if (!existing || (typeof existing === "string" && typeof item === "object")) {
            acc.set(name, item);
          }
          return acc;
        }, new Map<string, any>())
        .values(),
    ),
    documents: (old_data.documents || []).map(migrate_document),
    profiles: (old_data.profiles || []).map(migrate_profile),
    site_finances: (old_data.site_finances || []).map(migrate_site_finance),
    audit_logs: old_data.audit_logs || [],
    voice_tasks: old_data.voice_tasks || [],
    voice_task_recipients: old_data.voice_task_recipients || [],
    standalone_sessions: Array.isArray(old_data.standalone_sessions)
      ? old_data.standalone_sessions.map(migrate_session)
      : undefined,
  };
};

export const useSupabaseData = (
  user: User | null,
  is_auth_loading: boolean,
) => {
  const [data, set_data] = React.useState<AppData>(get_initial_data);
  const [deleted_ids, set_deleted_ids] = React.useState<DeletedIds>(
    get_initial_deleted_ids,
  );
  const [is_dirty, set_dirty] = React.useState(false);
  const [sync_status, set_sync_status] = React.useState<SyncStatus>("loading");
  const [is_sync_paused, set_is_sync_paused] = React.useState(false);
  const is_sync_paused_ref = React.useRef(false);
  is_sync_paused_ref.current = is_sync_paused;
  const [last_sync_error, set_last_sync_error] = React.useState<string | null>(
    null,
  );
  const [sync_log, set_sync_log] = React.useState<SyncLogEntry[]>([]);
  const [is_data_loading, set_is_data_loading] = React.useState(true);
  const [triggered_alerts, set_triggered_alerts] = React.useState<
    Appointment[]
  >([]);
  const [realtime_alerts, set_realtime_alerts] = React.useState<
    RealtimeAlert[]
  >([]);
  const [user_approval_alerts, set_user_approval_alerts] = React.useState<
    RealtimeAlert[]
  >([]);
  const [is_update_available, set_is_update_available] = React.useState(false);
  const [whatsapp_share_data, set_whatsapp_share_data] = React.useState<{
    text: string;
    phone?: string;
  } | null>(null);

  const share_via_whatsapp = React.useCallback((text: string, phone?: string) => {
    set_whatsapp_share_data({ text, phone });
  }, []);
  const is_online = useOnlineStatus();

  const user_ref = React.useRef(user);
  user_ref.current = user;
  const mutation_version_ref = React.useRef(0);
  const dirty_records_ref = React.useRef<DirtyRecordMap>({});
  const admin_viewing_user_id_ref = React.useRef<string | null>(null);

  const persist_dirty_queue = React.useCallback(
    async (queueSnapshot: DirtyRecordMap, targetUserId?: string | null) => {
      if (admin_viewing_user_id_ref.current) return;
      try {
        const db = await get_db();
        const key = getPendingDirtyQueueStorageKey(
          targetUserId !== undefined ? targetUserId : user_ref.current?.id,
        );
        if (hasDirtyRecordsInMap(queueSnapshot)) {
          await db.put(DELETED_IDS_STORE_NAME, queueSnapshot, key);
        } else {
          await db.delete(DELETED_IDS_STORE_NAME, key);
        }
      } catch (err) {
        console.warn("Failed to persist pending dirty queue:", err);
      }
    },
    [],
  );

  const mark_dirty_records = React.useCallback(
    (table: string, ids: Array<string | number | undefined | null>) => {
      const validIds = ids
        .filter((v) => v !== undefined && v !== null && v !== "")
        .map((v) => String(v));
      if (validIds.length === 0) return;
      dirty_records_ref.current = mergeDirtyRecordMaps(dirty_records_ref.current, {
        [table]: validIds,
      });
      void persist_dirty_queue(dirty_records_ref.current);
    },
    [persist_dirty_queue],
  );

  const clear_dirty_records = React.useCallback(
    (clearedByTable?: Record<string, string[]>) => {
      dirty_records_ref.current = removeClearedDirtyRecords(
        dirty_records_ref.current,
        clearedByTable,
      );
      void persist_dirty_queue(dirty_records_ref.current);
    },
    [persist_dirty_queue],
  );

  // Safety Timeout: Force loading to false after 7 seconds if still stuck
  React.useEffect(() => {
    if (is_data_loading) {
      const timer = setTimeout(() => {
        console.warn("Initial data load timed out, forcing UI unlock.");
        set_is_data_loading(false);
      }, 7000);
      return () => clearTimeout(timer);
    }
  }, [is_data_loading]);

  const [admin_viewing_user_id, set_admin_viewing_user_id_internal] = React.useState<
    string | null
  >(null);
  admin_viewing_user_id_ref.current = admin_viewing_user_id;

  const set_admin_viewing_user_id = React.useCallback(
    (id: string | null) => {
      if (id === null && admin_viewing_user_id !== null) {
        set_is_data_loading(true); // Prevent race condition when leaving user view
      }
      set_admin_viewing_user_id_internal(id);
    },
    [admin_viewing_user_id],
  );

  // Reset admin viewing mode when user changes (e.g. logout)
  React.useEffect(() => {
    set_admin_viewing_user_id_internal(null);
  }, [user?.id]);

  // Check for updates by fetching version.json from server
  React.useEffect(() => {
    const check_for_updates = async () => {
      try {
        // Fetch version.json with a timestamp to bypass browser cache
        const response = await fetch(`/version.json?t=${Date.now()}`);
        if (!response.ok) return;
        
        const contentType = response.headers.get("content-type");
        if (contentType && contentType.includes("text/html")) {
          return; // Avoid parsing HTML fallback
        }

        const text = await response.text();
        let server_data;
        try {
          server_data = JSON.parse(text);
        } catch (e) {
          // If the response is not valid JSON, silently return
          return;
        }

        const stored_version = localStorage.getItem("app_version");

        // Update is available if:
        // 1. Current hardcoded APP_VERSION is not equal to server version
        // 2. OR stored local version is not equal to server version
        if (
          server_data.version !== APP_VERSION ||
          (stored_version && stored_version !== server_data.version)
        ) {
          console.log(
            `Update available: Server(${server_data.version}) vs App(${APP_VERSION})`,
          );
          set_is_update_available(true);
          
          // Auto Update Logic with infinite loop prevention
          const lastAutoUpdateStr = sessionStorage.getItem('last_auto_update_time');
          const lastAutoUpdate = lastAutoUpdateStr ? parseInt(lastAutoUpdateStr, 10) : 0;
          const timeSinceLastUpdate = Date.now() - lastAutoUpdate;
          
          // Only auto-reload if we haven't tried in the last 60 seconds
          if (timeSinceLastUpdate > 60000) {
            sessionStorage.setItem('last_auto_update_time', Date.now().toString());
            console.log("Automatically applying update...");
            
            try {
              if ('serviceWorker' in navigator) {
                const registrations = await navigator.serviceWorker.getRegistrations();
                for (const registration of registrations) {
                  await registration.unregister();
                }
              }
              if ('caches' in window) {
                  const cacheNames = await caches.keys();
                  for (let name of cacheNames) {
                      if (name !== 'lawyer-app-cache-v2026-12-13') { // Keep specific versions if needed, or clear all
                          await caches.delete(name);
                      }
                  }
              }
            } catch(e) {
                console.error("Cache clear failed during auto-update:", e);
            }
            
            localStorage.setItem("app_version", server_data.version || APP_VERSION);
            window.location.reload();
            return;
          }
        } else {
          set_is_update_available(false);
        }
      } catch (error) {
        // Silently fallback to basic local check if fetch fails (common in dev mode or offline)
        const stored_version = localStorage.getItem("app_version");
        if (stored_version && stored_version !== APP_VERSION) {
          set_is_update_available(true);
        }
      }
    };

    check_for_updates();

    // Optionally check every 30 minutes
    const interval = setInterval(check_for_updates, 30 * 60 * 1000);
    return () => clearInterval(interval);
  }, []);

  const effective_user_id = React.useMemo(() => {
    if (admin_viewing_user_id) return admin_viewing_user_id;
    if (!user) return null;
    const current_user_profile = data.profiles.find((p) => p.id === user.id);
    return current_user_profile?.lawyer_id || user.id;
  }, [user, data.profiles, admin_viewing_user_id]);

  const is_admin = React.useMemo(() => {
    if (!user) return false;
    const adminEmails = [
      "nahwiabdo@gmail.com",
      "avocat.nahwi@gmail.com",
      "sy963958932922@email.com",
    ];
    const normalizedEmail = (user.email || "").trim().toLowerCase();
    if (normalizedEmail && adminEmails.includes(normalizedEmail)) return true;
    if (
      String(user.user_metadata?.role || "").trim().toLowerCase() === "admin" ||
      String((user as any).app_metadata?.role || "").trim().toLowerCase() ===
        "admin"
    ) {
      return true;
    }
    const current_user_profile = data.profiles.find((p) => p.id === user.id);
    return String(current_user_profile?.role || "").trim().toLowerCase() === "admin";
  }, [user, data.profiles]);

  const current_user_profile: Profile | null = React.useMemo(() => {
    if (!user) return null;
    const found = data.profiles.find((p) => p.id === user.id);
    if (found) return found;
    const offlineCred = getOfflineCredentialByUserId(user.id);
    if (offlineCred?.profile) {
      return {
        ...offlineCred.profile,
        role: offlineCred.profile.role,
        permissions: offlineCred.profile.permissions ?? null,
      } as Profile;
    }
    return null;
  }, [user, data.profiles]);

  const current_user_permissions: Permissions = React.useMemo(() => {
    if (!user) return default_permissions;
    if (isAssistantProfile(current_user_profile)) {
      return normalizePermissions(
        current_user_profile?.permissions,
        current_user_profile,
      );
    }
    return FULL_OWNER_PERMISSIONS;
  }, [user, current_user_profile]);

  const [assistant_view_mode, set_assistant_view_mode_state] =
    React.useState<TasksAndSessionsViewMode>(() => {
      try {
        const saved = localStorage.getItem("assistant_view_mode");
        if (saved === "assigned" || saved === "all") return saved;
      } catch (e) {}
      return "all";
    });

  const visibility_state = React.useMemo(
    () =>
      getTaskAndSessionVisibilityState({
        permissions: current_user_permissions,
        profile: current_user_profile,
        requestedViewMode: assistant_view_mode,
      }),
    [current_user_permissions, current_user_profile, assistant_view_mode],
  );

  const set_assistant_view_mode = React.useCallback(
    (mode: TasksAndSessionsViewMode) => {
      const nextMode: TasksAndSessionsViewMode =
        mode === "assigned" ? "assigned" : "all";
      if (visibility_state.isManagerRestricted && nextMode === "all") {
        set_assistant_view_mode_state("assigned");
        return;
      }
      set_assistant_view_mode_state(nextMode);
      try {
        localStorage.setItem("assistant_view_mode", nextMode);
        if (user?.id) {
          localStorage.setItem(`assistant_view_mode_${user.id}`, nextMode);
        }
      } catch (e) {
        console.error("Error persisting assistant view mode:", e);
      }
    },
    [user?.id, visibility_state.isManagerRestricted],
  );

  React.useEffect(() => {
    if (visibility_state.isManagerRestricted && assistant_view_mode !== "assigned") {
      set_assistant_view_mode_state("assigned");
    }
  }, [visibility_state.isManagerRestricted, assistant_view_mode]);

  const filtered_data = React.useMemo(() => {
    if (!is_admin) {
      if (isAssistantProfile(current_user_profile)) {
        const parentLawyerProfile = current_user_profile?.lawyer_id
          ? data.profiles.find((p) => p.id === current_user_profile.lawyer_id)
          : null;
        if (
          !canAssistantAccessOffice(
            current_user_profile,
            current_user_permissions,
          ) ||
          !canAssistantAccessOfficeWithSubscription(
            current_user_profile,
            parentLawyerProfile,
            data.profiles,
          ).allowed
        ) {
          return {
            ...get_initial_data(),
            profiles: data.profiles,
          };
        }
        const scopedData = enforceVisibilityOnAppData(
          data,
          current_user_permissions,
          current_user_profile,
          "all",
          effective_user_id,
        );
        return {
          ...scopedData,
          assistants: mergeRegisteredAssistantsIntoDropdown(
            scopedData.assistants,
            data.profiles,
            effective_user_id,
            deleted_ids.assistants,
          ),
        };
      }
      return {
        ...data,
        assistants: mergeRegisteredAssistantsIntoDropdown(
          data.assistants,
          data.profiles,
          effective_user_id,
          deleted_ids.assistants,
        ),
      };
    }

    // If admin but NOT viewing a specific user, default to viewing ONLY their own data
    // This prevents admins from seeing everyone's data mixed together by default.
    const target_user_id = admin_viewing_user_id || user?.id;

    if (!target_user_id) return data;

    const scopedAdminAssistants = Array.from(
      data.assistants
        .filter((a: any) => {
          if (typeof a === "string") {
            return a === "بدون تخصيص";
          }
          if (typeof a === "object" && a !== null && "user_id" in a) {
            if (is_admin && !admin_viewing_user_id) {
              return a.user_id === user?.id;
            }
            return a.user_id === target_user_id;
          }
          return false;
        })
        .reduce((acc: Map<string, any>, a: any) => {
          const name = typeof a === "string" ? a : String(a.name || "بدون اسم");
          const existing = acc.get(name);
          if (!existing || (typeof existing === "string" && typeof a === "object")) {
            acc.set(name, a);
          }
          return acc;
        }, new Map<string, any>())
        .values(),
    );

    return {
      ...data,
      clients: data.clients.filter((c) => c.user_id === target_user_id),
      admin_tasks: data.admin_tasks.filter((t) => t.user_id === target_user_id),
      appointments: data.appointments.filter(
        (a) => a.user_id === target_user_id,
      ),
      accounting_entries: data.accounting_entries.filter(
        (e) => e.user_id === target_user_id,
      ),
      invoices: data.invoices.filter((i) => i.user_id === target_user_id),
      documents: data.documents.filter((d) => d.user_id === target_user_id),
      site_finances: data.site_finances.filter(
        (f) => f.user_id === target_user_id,
      ),
      assistants: mergeRegisteredAssistantsIntoDropdown(
        scopedAdminAssistants,
        data.profiles,
        target_user_id,
        deleted_ids.assistants,
      ),
    };
  }, [
    data,
    is_admin,
    admin_viewing_user_id,
    user?.id,
    current_user_profile,
    current_user_permissions,
    effective_user_id,
    deleted_ids.assistants,
  ]);

  const view_filtered_admin_tasks = React.useMemo(
    () =>
      filterAdminTasksForUser(
        filtered_data.admin_tasks,
        current_user_permissions,
        current_user_profile,
        visibility_state.effectiveViewMode,
        effective_user_id,
      ),
    [
      filtered_data.admin_tasks,
      current_user_permissions,
      current_user_profile,
      visibility_state.effectiveViewMode,
      effective_user_id,
    ],
  );

  const filtered_clients = React.useMemo(() => {
    return sanitizeClientsHierarchyForUser(
      filtered_data.clients,
      current_user_permissions,
      current_user_profile,
      visibility_state.effectiveViewMode,
      effective_user_id,
    );
  }, [
    filtered_data.clients,
    current_user_permissions,
    current_user_profile,
    visibility_state.effectiveViewMode,
    effective_user_id,
  ]);

  const [local_cache_ready_key, set_local_cache_ready_key] = React.useState<string>("");
  const loaded_cache_key_ref = React.useRef<string>("");
  const persist_requested_ref = React.useRef<boolean>(false);

  // Load initial data from IndexedDB ONLY when user/viewing target changes (never clobber in-memory state on online/offline flips)
  React.useEffect(() => {
    const targetCacheKey = `${user?.id || "guest"}:${admin_viewing_user_id || "self"}`;
    const load_local_data = async () => {
      if (is_auth_loading) return;
      if (loaded_cache_key_ref.current === targetCacheKey) return;
      loaded_cache_key_ref.current = targetCacheKey;

      // If admin is viewing a specific user, we don't load local data for the admin.
      // Instead, we let the sync fetch the remote data for that user.
      if (admin_viewing_user_id) {
        console.log(
          "Admin is viewing user:",
          admin_viewing_user_id,
          " - skipping local load.",
        );
        set_data(get_initial_data());
        set_deleted_ids(get_initial_deleted_ids());
        set_is_data_loading(true); // Ensure sync is triggered
        set_local_cache_ready_key(targetCacheKey);
        return;
      }

      const storage_key = get_app_data_key(user?.id || null);
      console.log(`Loading local data for key: ${storage_key}`);

      try {
        const db = await get_db();
        const cached_data = await db.get(DATA_STORE_NAME, storage_key);
        let has_local_data = false;
        if (cached_data) {
          console.log(
            "Loaded data from IndexedDB for user:",
            user?.id || "guest",
          );

          // Migration: Rename camelCase to snake_case and handle old structures
          const migrated = migrate_data(cached_data);
          const localProfile =
            migrated.profiles.find((p) => p.id === user?.id) ||
            (user?.id
              ? (getOfflineCredentialByUserId(user.id)?.profile as
                  | Profile
                  | undefined)
              : undefined);
          const localParentProfile = localProfile?.lawyer_id
            ? migrated.profiles.find((p) => p.id === localProfile.lawyer_id)
            : null;
          const sanitizedLocal = isAssistantProfile(localProfile)
            ? !canAssistantAccessOffice(
                localProfile,
                normalizePermissions(localProfile?.permissions, localProfile),
              ) ||
              !canAssistantAccessOfficeWithSubscription(
                localProfile,
                localParentProfile,
                migrated.profiles,
              ).allowed
              ? {
                  ...get_initial_data(),
                  profiles: migrated.profiles,
                }
              : enforceVisibilityOnAppData(
                  migrated,
                  normalizePermissions(localProfile?.permissions, localProfile),
                  localProfile,
                  "all",
                  localProfile?.lawyer_id,
                )
            : migrated;
          set_data(sanitizedLocal);
          has_local_data =
            sanitizedLocal.clients.length > 0 ||
            sanitizedLocal.admin_tasks.length > 0 ||
            sanitizedLocal.appointments.length > 0 ||
            sanitizedLocal.accounting_entries.length > 0 ||
            (sanitizedLocal.standalone_sessions?.length || 0) > 0;
        } else {
          // Reset to initial data if no cache for this specific user
          set_data(get_initial_data());
        }

        const cached_deleted_ids = await db.get(
          DELETED_IDS_STORE_NAME,
          storage_key,
        );
        if (cached_deleted_ids) {
          console.log(
            "Loaded deleted_ids from IndexedDB for user:",
            user?.id || "guest",
          );
          set_deleted_ids(cached_deleted_ids);
        } else {
          set_deleted_ids(get_initial_deleted_ids());
        }

        const cached_dirty_queue = (await db.get(
          DELETED_IDS_STORE_NAME,
          getPendingDirtyQueueStorageKey(user?.id || null),
        )) as DirtyRecordMap | undefined;
        if (cached_dirty_queue && hasDirtyRecordsInMap(cached_dirty_queue)) {
          dirty_records_ref.current = cached_dirty_queue;
          set_dirty(true);
        } else {
          dirty_records_ref.current = {};
          set_dirty(false);
        }
        
        if (cached_data) {
          set_is_data_loading(false);
          set_sync_status((prev) => (prev === "syncing" ? "syncing" : "synced"));
          if (user?.id && !persist_requested_ref.current) {
            persist_requested_ref.current = true;
            requestPersistentStorage().catch(() => {});
          }
        }
      } catch (err) {
        console.error("Failed to load local data:", err);
        set_data(get_initial_data());
      } finally {
        set_local_cache_ready_key(targetCacheKey);
        // If we are offline or not logged in, we should stop loading here
        if (!user || !is_online_ref.current) {
          set_is_data_loading(false);
        }
      }
    };
    load_local_data();
  }, [user?.id, is_auth_loading, admin_viewing_user_id]);

  // If connection drops while waiting for initial load, release loader immediately without touching in-memory data
  React.useEffect(() => {
    const targetCacheKey = `${user?.id || "guest"}:${admin_viewing_user_id || "self"}`;
    if (
      !is_auth_loading &&
      local_cache_ready_key === targetCacheKey &&
      (!user || !is_online)
    ) {
      set_is_data_loading(false);
    }
  }, [user?.id, is_online, is_auth_loading, admin_viewing_user_id, local_cache_ready_key]);

  const [is_auto_sync_enabled, set_auto_sync_enabled_state] = React.useState<boolean>(() => {
    try {
      const saved = localStorage.getItem("is_auto_sync_enabled");
      if (saved !== null) return JSON.parse(saved);
    } catch (e) {}
    return true;
  });

  const [is_auto_archive_sync_enabled, set_auto_archive_sync_enabled_state] =
    React.useState<boolean>(() => {
      try {
        const saved = localStorage.getItem("is_auto_archive_sync_enabled");
        if (saved !== null) return JSON.parse(saved);
      } catch (e) {}
      return false;
    });

  const [auto_archive_sync_status, set_auto_archive_sync_status] =
    React.useState<AutoArchiveSyncStatus>("idle");
  const [auto_archive_folder_name, set_auto_archive_folder_name] =
    React.useState<string | null>(null);
  const [last_auto_archive_sync_at, set_last_auto_archive_sync_at] =
    React.useState<string | null>(null);
  const [last_auto_archive_sync_summary, set_last_auto_archive_sync_summary] =
    React.useState<ArchiveSyncSummary | null>(null);

  const [is_auto_backup_enabled, set_auto_backup_enabled_state] = React.useState<boolean>(() => {
    try {
      const saved = localStorage.getItem("is_auto_backup_enabled");
      if (saved !== null) return JSON.parse(saved);
    } catch (e) {}
    return false;
  });

  const [admin_tasks_layout, set_admin_tasks_layout_state] = React.useState<
    "horizontal" | "vertical"
  >(() => {
    try {
      const saved = localStorage.getItem("admin_tasks_layout");
      if (saved === "horizontal" || saved === "vertical") return saved;
    } catch (e) {}
    return "vertical";
  });

  // Load user specific settings when user changes
  React.useEffect(() => {
    if (!user?.id) return;
    try {
      const syncKey = `is_auto_sync_enabled_${user.id}`;
      const syncSaved = localStorage.getItem(syncKey);
      if (syncSaved !== null) set_auto_sync_enabled_state(JSON.parse(syncSaved));

      const archiveSyncKey = `is_auto_archive_sync_enabled_${user.id}`;
      const archiveSyncSaved = localStorage.getItem(archiveSyncKey);
      if (archiveSyncSaved !== null) {
        set_auto_archive_sync_enabled_state(JSON.parse(archiveSyncSaved));
      }

      const backupKey = `is_auto_backup_enabled_${user.id}`;
      const backupSaved = localStorage.getItem(backupKey);
      if (backupSaved !== null) set_auto_backup_enabled_state(JSON.parse(backupSaved));

      const layoutKey = `admin_tasks_layout_${user.id}`;
      const layoutSaved = localStorage.getItem(layoutKey);
      if (layoutSaved === "horizontal" || layoutSaved === "vertical") {
        set_admin_tasks_layout_state(layoutSaved as "horizontal" | "vertical");
      }

      const viewModeKey = `assistant_view_mode_${user.id}`;
      const viewModeSaved = localStorage.getItem(viewModeKey);
      if (viewModeSaved === "assigned" || viewModeSaved === "all") {
        set_assistant_view_mode_state(viewModeSaved);
      }
    } catch (e) {
      console.error("Error loading user settings from localStorage:", e);
    }
  }, [user?.id]);

  const realtime_scheduler_ref = React.useRef<RealtimeSyncScheduler | null>(
    null,
  );
  const raw_fetch_and_refresh_ref = React.useRef<
    ((options?: PullSyncOptions) => Promise<any>) | null
  >(null);
  const is_sync_running_ref = React.useRef<() => boolean>(() => false);
  const sync_status_val_ref = React.useRef<SyncStatus>(sync_status);
  sync_status_val_ref.current = sync_status;
  const is_dirty_val_ref = React.useRef<boolean>(is_dirty);
  is_dirty_val_ref.current = is_dirty;
  const deleted_ids_val_ref = React.useRef<DeletedIds>(deleted_ids);
  deleted_ids_val_ref.current = deleted_ids;
  const is_auto_sync_enabled_ref = React.useRef<boolean>(is_auto_sync_enabled);
  is_auto_sync_enabled_ref.current = is_auto_sync_enabled;
  const is_online_ref = React.useRef<boolean>(is_online);
  is_online_ref.current = is_online;
  const effective_user_id_val_ref = React.useRef<string | null>(effective_user_id);
  effective_user_id_val_ref.current = effective_user_id;
  const realtime_healthy_ref = React.useRef<boolean>(false);
  const had_realtime_disconnect_ref = React.useRef<boolean>(false);

  const is_remote_origin_syncing_ref = React.useRef<boolean>(false);

  const {
    manual_sync: raw_manual_sync,
    push_local_changes: raw_push_local_changes,
    fetch_and_refresh: raw_fetch_and_refresh,
    cancel_sync: raw_cancel_sync,
    is_sync_running,
  } = use_sync({
      user: user,
      effective_user_id: effective_user_id,
      local_data: data,
      deleted_ids: deleted_ids,
      on_data_synced: async (merged, options) => {
        if (options?.isRemoteOrigin) {
          is_remote_origin_syncing_ref.current = true;
        }
        try {
          // CRITICAL: Only save to local IndexedDB if we are NOT viewing another user.
          // Persist FIRST and re-throw on failure so useSync does NOT advance SyncCursorState prematurely.
          if (!admin_viewing_user_id) {
            const db = await get_db();
            const storage_key = get_app_data_key(user_ref.current?.id || null);
            await db.put(DATA_STORE_NAME, merged, storage_key);
          }
          set_data(merged);
          set_dirty(Boolean(options?.preserveDirty));
          set_is_data_loading(false);
        } finally {
          if (options?.isRemoteOrigin) {
            setTimeout(() => {
              is_remote_origin_syncing_ref.current = false;
            }, 100);
          }
        }
      },
      on_deletions_synced: (synced) => {
        set_deleted_ids((prev) => {
          const next = { ...prev };
          (Object.keys(synced) as (keyof DeletedIds)[]).forEach((key) => {
            if (Array.isArray(next[key]) && Array.isArray(synced[key])) {
              next[key] = (next[key] as string[]).filter(
                (id) => !(synced[key] as string[]).includes(id),
              ) as any;
            }
          });
          return next;
        });
      },
      on_documents_uploaded: (uploaded_doc_ids) => {
        set_data((prev) => {
          const next = { ...prev };
          if (next.documents) {
            next.documents = next.documents.map((doc) =>
              uploaded_doc_ids.includes(doc.id)
                ? { ...doc, local_state: "synced" }
                : doc,
            );
          }
          return next;
        });
      },
      on_sync_status_change: (status, err) => {
        set_sync_status(status);
        set_last_sync_error(err);
        if (status === "synced" || status === "error")
          set_is_data_loading(false);
      },
      on_log: (log) => {
        set_sync_log((prev) =>
          [
            {
              ...log,
              id: Math.random().toString(36).substring(2, 9),
              timestamp: new Date(),
            },
            ...prev,
          ].slice(0, 50),
        );
      },
      is_online: is_online,
      is_auth_loading: is_auth_loading,
      sync_status: sync_status,
      is_dirty: is_dirty,
      mutation_version_ref: mutation_version_ref,
      dirty_records_ref: dirty_records_ref,
      on_dirty_records_cleared: clear_dirty_records,
      on_sync_cycle_finished: (wasCancelled) => {
        realtime_scheduler_ref.current?.notifySyncFinished(wasCancelled);
      },
    });

  raw_fetch_and_refresh_ref.current = raw_fetch_and_refresh;
  is_sync_running_ref.current = is_sync_running;

  // Centralized debounced & coalesced Realtime scheduler (record-level hints)
  React.useEffect(() => {
    const scheduler = createRealtimeSyncScheduler({
      debounceMs: SYNC_CONFIG.REALTIME_DEBOUNCE_MS,
      isSyncRunning: () =>
        is_sync_running_ref.current() ||
        sync_status_val_ref.current === "syncing",
      onFlush: async (hintedTables, details) => {
        if (is_sync_paused_ref.current || !raw_fetch_and_refresh_ref.current) {
          return;
        }
        await raw_fetch_and_refresh_ref.current({
          hintedTables: hintedTables.length > 0 ? hintedTables : undefined,
          recordIdsByTable:
            details?.hintedRecordIdsByTable &&
            Object.keys(details.hintedRecordIdsByTable).length > 0
              ? details.hintedRecordIdsByTable
              : undefined,
          deletionHints:
            details?.deletionHints && details.deletionHints.length > 0
              ? details.deletionHints
              : undefined,
          immediate: true,
          reason: "تحديث فوري للسجل المتغيّر (Realtime)",
        });
      },
    });
    realtime_scheduler_ref.current = scheduler;
    return () => {
      scheduler.cancel();
      realtime_scheduler_ref.current = null;
    };
  }, [user?.id, effective_user_id]);

  const cancel_sync = React.useCallback(() => {
    is_sync_paused_ref.current = true;
    set_is_sync_paused(true);
    set_is_data_loading(false);
    realtime_scheduler_ref.current?.cancel();
    raw_cancel_sync();
  }, [raw_cancel_sync]);

  const manual_sync = React.useCallback(
    (options?: ManualSyncOptions) => {
      is_sync_paused_ref.current = false;
      set_is_sync_paused(false);
      return raw_manual_sync(options);
    },
    [raw_manual_sync],
  );

  const fetch_and_refresh = React.useCallback(
    (options?: PullSyncOptions) => {
      if (is_sync_paused_ref.current) return Promise.resolve();
      return raw_fetch_and_refresh(options);
    },
    [raw_fetch_and_refresh],
  );

  // Realtime Subscription for all data tables (record-level hints; no periodic polling fallback needed)
  React.useEffect(() => {
    if (!user || !is_online || is_auth_loading || !effective_user_id) {
      realtime_healthy_ref.current = false;
      return;
    }

    const supabase = get_supabase_client();
    if (!supabase) return;

    let isDisposing = false;

    const tables_with_user_id = [
      "clients",
      "cases",
      "stages",
      "sessions",
      "admin_tasks",
      "appointments",
      "accounting_entries",
      "assistants",
      "invoices",
      "invoice_items",
      "case_documents",
      "sync_deletions",
      "site_finances",
    ];

    const channelName = `office-sync-${user.id}-${effective_user_id}`;
    const channel = supabase.channel(channelName);

    tables_with_user_id.forEach((table) => {
      channel.on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: table,
          filter: `user_id=eq.${effective_user_id}`,
        },
        (payload: any) => {
          if (is_sync_paused_ref.current) return;
          realtime_scheduler_ref.current?.notifyEvent(table, {
            eventType: payload?.eventType,
            newRecord: payload?.new,
            oldRecord: payload?.old,
          });
        },
      );
    });

    channel.on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "profiles",
      },
      (payload: any) => {
        if (is_sync_paused_ref.current) return;
        const new_data = payload?.new as any;
        const old_data = payload?.old as any;
        const lawyer_id = new_data?.lawyer_id || old_data?.lawyer_id;
        const profile_id = new_data?.id || old_data?.id;

        if (
          is_admin ||
          lawyer_id === effective_user_id ||
          profile_id === user.id ||
          profile_id === effective_user_id
        ) {
          realtime_scheduler_ref.current?.notifyEvent("profiles", {
            recordId: profile_id ? String(profile_id) : undefined,
            eventType: payload?.eventType,
            newRecord: new_data,
            oldRecord: old_data,
          });
        }
      },
    );

    channel.on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "system_settings",
        filter: `key=eq.${CLOUD_RETENTION_SETTING_KEY}`,
      },
      (payload: any) => {
        const newRow = payload?.new as any;
        if (newRow && newRow.key === CLOUD_RETENTION_SETTING_KEY) {
          cacheCloudDocumentRetentionSettings(
            parseCloudRetentionSettingValue(newRow.value, newRow.updated_at),
          );
        }
      },
    );

    void fetchCloudDocumentRetentionSettings(supabase, { force: true });

    channel.subscribe((status: string) => {
      if (status === "SUBSCRIBED") {
        console.log(`Office Realtime subscribed: ${channelName}`);
        realtime_healthy_ref.current = true;
        if (had_realtime_disconnect_ref.current) {
          had_realtime_disconnect_ref.current = false;
          const cursor = loadSyncCursor(user.id, effective_user_id);
          const hasPendingLocal =
            is_dirty_val_ref.current ||
            hasDirtyRecordsInMap(dirty_records_ref.current) ||
            Object.values(deleted_ids_val_ref.current || {}).some(
              (arr: any) => Array.isArray(arr) && arr.length > 0,
            );
          const decision = decideEventDrivenTrigger({
            trigger: "realtime_reconnect",
            isOnline: is_online_ref.current,
            isAuthenticated: true,
            isSyncPaused: is_sync_paused_ref.current,
            isAutoSyncEnabled: is_auto_sync_enabled_ref.current,
            isAdminViewingOtherUser: Boolean(admin_viewing_user_id_ref.current),
            cursor,
            hasPendingLocalChanges: hasPendingLocal,
            realtimeHealthy: true,
            hadMissedOfflineGap: true,
          });
          if (decision.shouldSync) {
            if (decision.direction === "bidirectional") {
              void raw_manual_sync({
                mode: "bidirectional",
                force: true,
                reason: "استعادة التحديثات بعد انقطاع قناة المزامنة الفورية",
              }).catch((err) => console.warn("Realtime reconnect sync handled:", err));
            } else {
              void raw_fetch_and_refresh({
                immediate: true,
                reason: "جلب التغييرات الفائتة بعد انقطاع القناة الفورية",
              }).catch((err) => console.warn("Realtime reconnect pull handled:", err));
            }
          }
        }
      } else if (
        !isDisposing &&
        (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED")
      ) {
        realtime_healthy_ref.current = false;
        had_realtime_disconnect_ref.current = true;
      }
    });

    return () => {
      isDisposing = true;
      realtime_healthy_ref.current = false;
      realtime_scheduler_ref.current?.cancel();
      supabase.removeChannel(channel);
    };
  }, [
    user?.id,
    is_admin,
    is_online,
    is_auth_loading,
    effective_user_id,
    raw_fetch_and_refresh,
    raw_manual_sync,
  ]);

  // Event-driven app_open & reconnect handler (no unconditional pulls when nothing changed)
  const initial_cloud_refresh_key_ref = React.useRef<string>("");
  const was_offline_ref = React.useRef<boolean>(!is_online);
  const had_offline_gap_ref = React.useRef<boolean>(!is_online);

  React.useEffect(() => {
    if (!user?.id || is_auth_loading) return;
    const sessionRefreshKey = `${user.id}:${admin_viewing_user_id || "self"}`;
    if (local_cache_ready_key !== sessionRefreshKey) return;

    if (!is_online) {
      was_offline_ref.current = true;
      had_offline_gap_ref.current = true;
      return;
    }

    const justReconnected = was_offline_ref.current;
    was_offline_ref.current = false;

    const hasPendingLocalWork = () =>
      is_dirty_val_ref.current ||
      hasDirtyRecordsInMap(dirty_records_ref.current) ||
      Object.values(deleted_ids_val_ref.current || {}).some(
        (arr: any) => Array.isArray(arr) && arr.length > 0,
      ) ||
      (data_ref.current?.documents || []).some(
        (d) => d.local_state === "pending_upload",
      );

    const isLocalEffectivelyEmptyNow =
      data_ref.current.clients.length === 0 &&
      data_ref.current.admin_tasks.length === 0 &&
      data_ref.current.appointments.length === 0 &&
      data_ref.current.accounting_entries.length === 0 &&
      data_ref.current.invoices.length === 0 &&
      data_ref.current.documents.length === 0 &&
      (data_ref.current.standalone_sessions?.length || 0) === 0;

    const currentCursor = loadSyncCursor(
      user.id,
      effective_user_id || user.id,
    );

    if (justReconnected && initial_cloud_refresh_key_ref.current === sessionRefreshKey) {
      const decision = decideEventDrivenTrigger({
        trigger: "reconnect",
        isOnline: is_online,
        isAuthenticated: true,
        isSyncPaused: is_sync_paused_ref.current,
        isAutoSyncEnabled: is_auto_sync_enabled_ref.current,
        isAdminViewingOtherUser: Boolean(admin_viewing_user_id),
        cursor: currentCursor,
        isLocalEffectivelyEmpty: isLocalEffectivelyEmptyNow,
        hasPendingLocalChanges: hasPendingLocalWork(),
        hadMissedOfflineGap: had_offline_gap_ref.current,
      });
      had_offline_gap_ref.current = false;

      if (decision.shouldSync) {
        const timer = setTimeout(() => {
          if (decision.direction === "bidirectional") {
            void raw_manual_sync({
              mode: "bidirectional",
              force: true,
              reason: "مزامنة التغييرات المعلقة بعد استعادة الاتصال",
            }).catch((err) => console.warn("Reconnect sync handled:", err));
          } else {
            void raw_fetch_and_refresh({
              immediate: true,
              reason: "جلب التحديثات الفائتة بعد استعادة الاتصال",
            }).catch((err) => console.warn("Reconnect pull handled:", err));
          }
        }, 450);
        return () => clearTimeout(timer);
      }
      return;
    }

    if (initial_cloud_refresh_key_ref.current === sessionRefreshKey) return;
    initial_cloud_refresh_key_ref.current = sessionRefreshKey;
    had_offline_gap_ref.current = false;

    const appOpenDecision = decideEventDrivenTrigger({
      trigger: "app_open",
      isOnline: is_online,
      isAuthenticated: true,
      isSyncPaused: is_sync_paused_ref.current,
      isAutoSyncEnabled: is_auto_sync_enabled_ref.current,
      isAdminViewingOtherUser: Boolean(admin_viewing_user_id),
      cursor: currentCursor,
      isLocalEffectivelyEmpty: isLocalEffectivelyEmptyNow,
      hasPendingLocalChanges: hasPendingLocalWork(),
      realtimeHealthy: realtime_healthy_ref.current,
    });

    const checkServerBackupRestoreAndPull = async () => {
      try {
        const supabase = get_supabase_client();
        const officeId = effective_user_id || user.id;
        if (!supabase || !officeId || !is_online) return false;
        const markerStorageKey = `office_last_handled_restore_${user.id}_${officeId}`;
        let lastHandledAt = "";
        try {
          lastHandledAt = localStorage.getItem(markerStorageKey) || "";
        } catch {
          // ignore
        }

        const res: any = await Promise.race([
          supabase
            .from("audit_logs")
            .select("created_at, entity_id")
            .eq("office_id", officeId)
            .eq("action", "OFFICE_BACKUP_RESTORED")
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle(),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error("restore_marker_timeout")), 2500),
          ),
        ]);

        const latestRestoreAt = String(res?.data?.created_at || "");
        if (!latestRestoreAt) return false;

        const latestMs = Date.parse(latestRestoreAt);
        const baselineIso = lastHandledAt || currentCursor?.fullSyncCompletedAt || "";
        const baselineMs = baselineIso ? Date.parse(baselineIso) : 0;

        if (Number.isFinite(latestMs) && latestMs > (Number.isFinite(baselineMs) ? baselineMs : 0)) {
          try {
            localStorage.setItem(markerStorageKey, latestRestoreAt);
          } catch {
            // ignore
          }
          const emptyDel = get_initial_deleted_ids();
          deleted_ids_val_ref.current = emptyDel;
          set_deleted_ids(emptyDel);
          try {
            const db = await get_db();
            const storage_key = get_app_data_key(user.id);
            await db.put(DELETED_IDS_STORE_NAME, emptyDel, storage_key);
          } catch {
            // ignore
          }
          clearSyncCursor(user.id, officeId);
          setTimeout(() => {
            if (is_sync_paused_ref.current) return;
            void raw_fetch_and_refresh({
              forceFull: true,
              immediate: true,
              reason: "جلب بيانات المكتب بعد استعادة النسخة الاحتياطية",
            }).catch((err) => console.warn("Restore marker pull handled:", err));
          }, 120);
          return true;
        }
      } catch {
        // Non-fatal
      }
      return false;
    };

    if (!appOpenDecision.shouldSync) {
      void checkServerBackupRestoreAndPull();
      set_is_data_loading(false);
      set_sync_status((prev) => (prev === "loading" ? "synced" : prev));
      return;
    }

    const timer = setTimeout(async () => {
      if (is_sync_paused_ref.current) return;
      const officeIdForPending = effective_user_id || user.id;
      if (officeIdForPending && is_online) {
        try {
          const pendingKey = `pending_backup_unblock_${officeIdForPending}`;
          const rawPending = localStorage.getItem(pendingKey);
          if (rawPending) {
            await flushPendingBackupUnblockDeletions(officeIdForPending);
          }
        } catch {
          // ignore
        }
      }
      const handledRestore = await checkServerBackupRestoreAndPull();
      if (handledRestore) return;
      if (appOpenDecision.direction === "push") {
        void raw_push_local_changes({
          reason: "رفع التعديلات المحلية المعلقة عند فتح التطبيق",
          explicitDirtyOnly: true,
        }).catch((err) => console.warn("App open pending push handled:", err));
      } else if (appOpenDecision.direction === "bidirectional") {
        void raw_manual_sync({
          mode: "bidirectional",
          force: true,
          reason: "مزامنة ثنائية عند فتح التطبيق",
        }).catch((err) => console.warn("Initial sync handled:", err));
      } else {
        void raw_fetch_and_refresh({
          immediate: true,
          reason: admin_viewing_user_id
            ? "جلب بيانات المكتب المحدد"
            : "تهيئة أولية عند فتح التطبيق",
        }).catch((err) => console.warn("Initial pull handled:", err));
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [
    user?.id,
    effective_user_id,
    is_online,
    is_auth_loading,
    admin_viewing_user_id,
    local_cache_ready_key,
    raw_fetch_and_refresh,
    raw_manual_sync,
    raw_push_local_changes,
  ]);

  // Event-driven foreground resume check ONLY (0 periodic interval polling)
  const last_foreground_check_at_ref = React.useRef<number>(0);
  React.useEffect(() => {
    if (!user?.id || !is_online || is_auth_loading || admin_viewing_user_id) {
      return;
    }
    const isAdminOrOfficeManager =
      is_admin || !current_user_profile?.lawyer_id;
    if (!isAdminOrOfficeManager) return;

    const runForegroundResumeCheck = () => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState !== "visible"
      ) {
        return;
      }
      if (
        sync_status_val_ref.current === "syncing" ||
        is_sync_running_ref.current()
      ) {
        return;
      }
      const hasPendingDeletes = Object.values(
        deleted_ids_val_ref.current || {},
      ).some((arr: any) => Array.isArray(arr) && arr.length > 0);
      const hasPendingLocal =
        is_dirty_val_ref.current ||
        hasDirtyRecordsInMap(dirty_records_ref.current) ||
        hasPendingDeletes ||
        (data_ref.current?.documents || []).some(
          (d) => d.local_state === "pending_upload",
        );

      const cursor = loadSyncCursor(
        user.id,
        effective_user_id_val_ref.current || user.id,
      );
      const decision = decideEventDrivenTrigger({
        trigger: "foreground_resume",
        isOnline: is_online_ref.current,
        isAuthenticated: true,
        isSyncPaused: is_sync_paused_ref.current,
        isAutoSyncEnabled: is_auto_sync_enabled_ref.current,
        isAdminViewingOtherUser: Boolean(admin_viewing_user_id_ref.current),
        cursor,
        hasPendingLocalChanges: hasPendingLocal,
        realtimeHealthy: realtime_healthy_ref.current,
        hadMissedOfflineGap:
          had_realtime_disconnect_ref.current || had_offline_gap_ref.current,
      });
      if (!decision.shouldSync) {
        return;
      }

      const now = Date.now();
      if (
        now - last_foreground_check_at_ref.current <
        SYNC_CONFIG.FOREGROUND_CHECK_COOLDOWN_MS
      ) {
        return;
      }
      last_foreground_check_at_ref.current = now;

      if (decision.direction === "push") {
        void raw_push_local_changes({
          reason: "رفع التعديلات المعلقة عند العودة للتطبيق",
          explicitDirtyOnly: true,
        }).catch((err) => console.warn("Foreground push handled:", err));
      } else {
        had_realtime_disconnect_ref.current = false;
        had_offline_gap_ref.current = false;
        void raw_fetch_and_refresh({
          immediate: true,
          reason: "استدراك تحديثات السحابة بعد انقطاع القناة الفورية",
        }).catch((err) => console.warn("Foreground catch-up handled:", err));
      }
    };

    const handleVisibilityOrFocus = () => {
      if (
        typeof document === "undefined" ||
        document.visibilityState === "visible"
      ) {
        runForegroundResumeCheck();
      }
    };

    if (typeof window !== "undefined") {
      window.addEventListener("focus", handleVisibilityOrFocus);
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    }

    return () => {
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", handleVisibilityOrFocus);
      }
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      }
    };
  }, [
    user?.id,
    is_online,
    is_auth_loading,
    admin_viewing_user_id,
    is_admin,
    current_user_profile?.lawyer_id,
    raw_fetch_and_refresh,
    raw_push_local_changes,
  ]);

  const set_auto_sync_enabled = React.useCallback(
    (enabled: boolean) => {
      set_auto_sync_enabled_state(enabled);
      try {
        localStorage.setItem("is_auto_sync_enabled", JSON.stringify(enabled));
        if (user?.id) {
          localStorage.setItem(`is_auto_sync_enabled_${user.id}`, JSON.stringify(enabled));
        }
      } catch (e) {
        console.error("Error persisting auto sync setting:", e);
      }
    },
    [user?.id],
  );

  const set_auto_archive_sync_enabled = React.useCallback(
    (enabled: boolean) => {
      set_auto_archive_sync_enabled_state(enabled);
      try {
        localStorage.setItem(
          "is_auto_archive_sync_enabled",
          JSON.stringify(enabled),
        );
        if (user?.id) {
          localStorage.setItem(
            `is_auto_archive_sync_enabled_${user.id}`,
            JSON.stringify(enabled),
          );
        }
      } catch (e) {
        console.error("Error persisting auto archive sync setting:", e);
      }
    },
    [user?.id],
  );

  const set_auto_backup_enabled = React.useCallback(
    (enabled: boolean) => {
      set_auto_backup_enabled_state(enabled);
      try {
        localStorage.setItem("is_auto_backup_enabled", JSON.stringify(enabled));
        if (user?.id) {
          localStorage.setItem(`is_auto_backup_enabled_${user.id}`, JSON.stringify(enabled));
        }
      } catch (e) {
        console.error("Error persisting auto backup setting:", e);
      }
    },
    [user?.id],
  );

  const set_admin_tasks_layout = React.useCallback(
    (layout: "horizontal" | "vertical") => {
      set_admin_tasks_layout_state(layout);
      try {
        localStorage.setItem("admin_tasks_layout", layout);
        if (user?.id) {
          localStorage.setItem(`admin_tasks_layout_${user.id}`, layout);
        }
      } catch (e) {
        console.error("Error persisting admin tasks layout setting:", e);
      }
    },
    [user?.id],
  );

  // Perform daily auto-backup and download backup on actual user login if enabled
  React.useEffect(() => {
    if (!user?.id || !is_auto_backup_enabled || is_data_loading || !data) return;

    const loginFlagKey = `just_logged_in_user_${user.id}`;
    const isJustLoggedIn = sessionStorage.getItem(loginFlagKey) === "true";

    const todayStr = new Date().toISOString().split("T")[0];
    const userKey = user.id;

    try {
      const dataStr = JSON.stringify(data, null, 2);
      try {
        localStorage.setItem(`auto_backup_data_${userKey}`, dataStr);
      } catch (storageErr: any) {
        if (
          storageErr?.name === "QuotaExceededError" ||
          String(storageErr).includes("QuotaExceededError") ||
          String(storageErr).includes("Exceeded")
        ) {
          console.warn("LocalStorage quota exceeded for auto backup, clearing old backups...");
          for (let i = localStorage.length - 1; i >= 0; i--) {
            const key = localStorage.key(i);
            if (key && key.startsWith("auto_backup_data_") && key !== `auto_backup_data_${userKey}`) {
              localStorage.removeItem(key);
            }
          }
          try {
            const slimData = {
              ...data,
              documents: (data.documents || []).map((d: any) => ({
                ...d,
                storage_path: d.storage_path ? "[stored]" : undefined,
              })),
            };
            localStorage.setItem(`auto_backup_data_${userKey}`, JSON.stringify(slimData));
          } catch (e2) {
            console.warn("Auto backup storage skipped due to browser storage limits.");
          }
        } else {
          throw storageErr;
        }
      }
      localStorage.setItem(`last_auto_backup_date_${userKey}`, todayStr);
      localStorage.setItem(`last_auto_backup_time_${userKey}`, new Date().toISOString());

      // Only trigger file download if user performed an explicit login action in this session
      if (isJustLoggedIn) {
        sessionStorage.removeItem(loginFlagKey); // Remove flag so page refreshes will NOT download

        const blob = new Blob([dataStr], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `lawyer_backup_${todayStr}.json`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
        console.log("Backup file downloaded on explicit user login for:", userKey);
      }
    } catch (e) {
      console.error("Failed to process auto backup on login:", e);
    }
  }, [is_auto_backup_enabled, is_data_loading, data, user?.id]);

  const [location_order, set_location_order] = React.useState<string[]>([]);

  const set_full_data = React.useCallback(
    (new_data: Partial<AppData> | ((prev: AppData) => Partial<AppData>)) => {
      mutation_version_ref.current += 1;
      set_data((prev) => {
        const updates =
          typeof new_data === "function" ? new_data(prev) : new_data;
        const merged = { ...prev, ...updates };
        // Apply migration to ensure consistency even on manual imports
        return migrate_data(merged);
      });
      set_dirty(true);
      is_sync_paused_ref.current = false;
      set_is_sync_paused(false);
      // Do NOT clobber active "syncing" status so concurrent syncs cannot start and stale commits know mutations occurred
      set_sync_status((prev) => (prev === "syncing" ? "syncing" : "synced"));
      set_last_sync_error(null);
    },
    [],
  );

  const is_restoring_backup_ref = React.useRef(false);

  const flushPendingBackupUnblockDeletions = React.useCallback(
    async (targetOfficeId: string, extraRecordIds?: string[]): Promise<boolean> => {
      if (!targetOfficeId || !is_online_ref.current) return false;
      const pendingKey = `pending_backup_unblock_${targetOfficeId}`;
      const idSet = new Set<string>(
        (extraRecordIds || []).map((v) => String(v || "").trim()).filter(Boolean),
      );
      try {
        const stored = localStorage.getItem(pendingKey);
        if (stored) {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed)) {
            parsed.forEach((v) => {
              const s = String(v || "").trim();
              if (s) idSet.add(s);
            });
          }
        }
      } catch {
        // ignore
      }
      if (idSet.size === 0) return true;

      const supabase = get_service_supabase_client() || get_supabase_client();
      if (!supabase) return false;

      const memberSet = new Set<string>([targetOfficeId]);
      if (user_ref.current?.id) memberSet.add(user_ref.current.id);
      for (const p of data_ref.current?.profiles || []) {
        if (p?.id && (p.id === targetOfficeId || p.lawyer_id === targetOfficeId)) {
          memberSet.add(p.id);
        }
      }
      const memberList = Array.from(memberSet);
      const ids = Array.from(idSet);
      const CHUNK = 100;
      let allOk = true;

      for (let i = 0; i < ids.length; i += CHUNK) {
        const chunk = ids.slice(i, i + CHUNK);
        try {
          const res: any = await Promise.race([
            supabase
              .from("sync_deletions")
              .delete()
              .in("user_id", memberList)
              .in("record_id", chunk),
            new Promise((_, reject) =>
              setTimeout(() => reject(new Error("unblock_deletions_timeout")), 3500),
            ),
          ]);
          if (res?.error) {
            allOk = false;
          }
        } catch {
          allOk = false;
        }
      }

      if (allOk) {
        try {
          localStorage.removeItem(pendingKey);
        } catch {
          // ignore
        }
      }
      return allOk;
    },
    [],
  );

  const restore_user_backup = React.useCallback(
    async (
      importedData: Partial<AppData>,
    ): Promise<{ ok: boolean; syncedToCloud: boolean }> => {
      const currentUserId = user_ref.current?.id || "";
      const officeId = effective_user_id_val_ref.current || currentUserId;
      const restoreNowIso = new Date().toISOString();

      is_restoring_backup_ref.current = true;
      try {
        const migrated = migrate_data({
          ...get_initial_data(),
          ...importedData,
          // Preserve live profiles/permissions/subscriptions from current session
          profiles:
            data_ref.current?.profiles && data_ref.current.profiles.length > 0
              ? data_ref.current.profiles
              : importedData.profiles || [],
        });

        const dirtyByTable: DirtyRecordMap = {};
        const addDirty = (tbl: string, idVal: unknown) => {
          const s = idVal !== undefined && idVal !== null ? String(idVal).trim() : "";
          if (!s) return;
          if (!dirtyByTable[tbl]) dirtyByTable[tbl] = [];
          dirtyByTable[tbl].push(s);
        };
        const allRecordIds = new Set<string>();
        const trackId = (tbl: string, idVal: unknown) => {
          const s = idVal !== undefined && idVal !== null ? String(idVal).trim() : "";
          if (!s) return;
          addDirty(tbl, s);
          allRecordIds.add(s);
        };

        const stampedClients = (migrated.clients || []).map((cl) => {
          trackId("clients", cl.id);
          return {
            ...cl,
            user_id: (cl as any).user_id || officeId || undefined,
            updated_at: restoreNowIso,
            cases: (cl.cases || []).map((cs) => {
              trackId("cases", cs.id);
              return {
                ...cs,
                user_id: (cs as any).user_id || officeId || undefined,
                updated_at: restoreNowIso,
                stages: (cs.stages || []).map((st) => {
                  trackId("stages", st.id);
                  return {
                    ...st,
                    user_id: (st as any).user_id || officeId || undefined,
                    updated_at: restoreNowIso,
                    sessions: (st.sessions || []).map((se) => {
                      trackId("sessions", se.id);
                      return {
                        ...se,
                        user_id: (se as any).user_id || officeId || undefined,
                        updated_at: restoreNowIso,
                      };
                    }),
                  };
                }),
              };
            }),
          };
        });

        const stampedAdminTasks = (migrated.admin_tasks || []).map((t) => {
          trackId("admin_tasks", t.id);
          return {
            ...t,
            user_id: (t as any).user_id || officeId || undefined,
            updated_at: restoreNowIso,
          };
        });

        const stampedAppointments = (migrated.appointments || []).map((a) => {
          trackId("appointments", a.id);
          return {
            ...a,
            user_id: (a as any).user_id || officeId || undefined,
            updated_at: restoreNowIso,
          };
        });

        const stampedAccounting = (migrated.accounting_entries || []).map((e) => {
          trackId("accounting_entries", e.id);
          return {
            ...e,
            user_id: (e as any).user_id || officeId || undefined,
            updated_at: restoreNowIso,
          };
        });

        const stampedInvoices = (migrated.invoices || []).map((inv) => {
          trackId("invoices", inv.id);
          return {
            ...inv,
            user_id: (inv as any).user_id || officeId || undefined,
            updated_at: restoreNowIso,
            items: (inv.items || []).map((it) => {
              trackId("invoice_items", it.id);
              return {
                ...it,
                user_id: (it as any).user_id || officeId || undefined,
                updated_at: restoreNowIso,
              };
            }),
          };
        });

        const stampedDocuments = (migrated.documents || []).map((doc) => {
          trackId("case_documents", doc.id);
          return {
            ...doc,
            user_id: (doc as any).user_id || officeId || undefined,
            updated_at: restoreNowIso,
          };
        });

        const stampedAssistants = (migrated.assistants || []).map((a) => {
          const name = typeof a === "string" ? a : a?.name;
          if (name) trackId("assistants", name);
          if (typeof a === "string") return a;
          return {
            ...a,
            user_id: (a as any).user_id || officeId || undefined,
            updated_at: restoreNowIso,
          };
        });

        const restoredData: AppData = {
          ...migrated,
          clients: stampedClients,
          admin_tasks: stampedAdminTasks,
          appointments: stampedAppointments,
          accounting_entries: stampedAccounting,
          invoices: stampedInvoices,
          documents: stampedDocuments,
          assistants: stampedAssistants,
        };

        // Clear any pending local deletions so restored records are not re-deleted
        const emptyDel = get_initial_deleted_ids();
        deleted_ids_val_ref.current = emptyDel;
        set_deleted_ids(emptyDel);

        // Apply restored data locally & mark all restored records dirty for upload
        mutation_version_ref.current += 1;
        data_ref.current = restoredData;
        set_data(restoredData);
        dirty_records_ref.current = mergeDirtyRecordMaps(
          dirty_records_ref.current,
          dirtyByTable,
        );
        void persist_dirty_queue(dirty_records_ref.current);
        set_dirty(true);
        is_sync_paused_ref.current = false;
        set_is_sync_paused(false);
        set_sync_status((prev) => (prev === "syncing" ? "syncing" : "synced"));
        set_last_sync_error(null);

        try {
          const db = await get_db();
          const storage_key = get_app_data_key(currentUserId || null);
          await db.put(DATA_STORE_NAME, restoredData, storage_key);
          await db.put(DELETED_IDS_STORE_NAME, emptyDel, storage_key);
        } catch (err) {
          console.warn("IndexedDB persist during user backup restore:", err);
        }

        const unblockIdsList = Array.from(allRecordIds);
        if (officeId && unblockIdsList.length > 0) {
          try {
            localStorage.setItem(
              `pending_backup_unblock_${officeId}`,
              JSON.stringify(unblockIdsList),
            );
          } catch {
            // ignore
          }
        }

        if (currentUserId && officeId) {
          clearSyncCursor(currentUserId, officeId);
        }

        if (
          !is_online_ref.current ||
          !currentUserId ||
          admin_viewing_user_id_ref.current
        ) {
          return { ok: true, syncedToCloud: false };
        }

        // Delete any post-backup sync_deletions tombstones in Supabase before syncing
        await flushPendingBackupUnblockDeletions(officeId, unblockIdsList);

        const syncOutcome = await raw_manual_sync({
          mode: "bidirectional",
          force: true,
          reason: "رفع النسخة الاحتياطية المستعادة إلى السحابة وتصحيح السجلات المحذوفة",
        });

        const syncedToCloud = syncOutcome === "completed";
        if (syncedToCloud && officeId) {
          try {
            localStorage.setItem(
              `office_last_handled_restore_${currentUserId}_${officeId}`,
              restoreNowIso,
            );
            const sb = get_service_supabase_client() || get_supabase_client();
            if (sb) {
              await Promise.race([
                sb.from("audit_logs").insert([
                  {
                    office_id: officeId,
                    user_id: currentUserId,
                    user_name:
                      user_ref.current?.user_metadata?.full_name ||
                      user_ref.current?.email ||
                      "المستخدم",
                    action: "OFFICE_BACKUP_RESTORED",
                    entity_type: "backup_restore",
                    entity_id: `user_restore_${Date.now()}`,
                    details: `استعادة نسخة احتياطية من حساب المستخدم ورفعها للسحابة (${unblockIdsList.length} سجل)`,
                    created_at: restoreNowIso,
                  },
                ]),
                new Promise((_, reject) =>
                  setTimeout(() => reject(new Error("user_restore_marker_timeout")), 2000),
                ),
              ]);
            }
          } catch {
            // Non-fatal
          }
        }

        return { ok: true, syncedToCloud };
      } finally {
        is_restoring_backup_ref.current = false;
      }
    },
    [flushPendingBackupUnblockDeletions, persist_dirty_queue, raw_manual_sync],
  );

  // Persist data to IndexedDB whenever it changes
  React.useEffect(() => {
    const save_to_db = async () => {
      if (is_data_loading || admin_viewing_user_id) return; // Don't save while initial loading is in progress or viewing another user
      try {
        const db = await get_db();
        const storage_key = get_app_data_key(user?.id || null);
        await db.put(DATA_STORE_NAME, data, storage_key);
        if (user?.id) {
          saveLocalSnapshotTimestamp(user.id);
          if (!persist_requested_ref.current) {
            persist_requested_ref.current = true;
            requestPersistentStorage().catch(() => {});
          }
        }
      } catch (err) {
        console.error("Failed to save data to IndexedDB:", err);
      }
    };
    save_to_db();
  }, [data, user?.id, is_data_loading, admin_viewing_user_id]);

  const save_local_snapshot_now = React.useCallback(async () => {
    const currentUserId = user_ref.current?.id || null;
    if (!currentUserId) {
      return {
        ok: false,
        syncedToCloud: false,
        persisted: false,
        appShellCached: false,
        summary: await getLocalDataSummaryForUser(null),
      };
    }

    let syncedToCloud = false;
    if (is_online_ref.current && !admin_viewing_user_id_ref.current) {
      try {
        const syncOutcome = await raw_manual_sync({
          mode: "bidirectional",
          force: true,
          reason: "تحديث وحفظ النسخة المحلية للعمل دون إنترنت",
        });
        syncedToCloud = syncOutcome === "completed";
      } catch {
        syncedToCloud = false;
      }
    }

    if (!admin_viewing_user_id_ref.current) {
      try {
        const db = await get_db();
        const storage_key = get_app_data_key(currentUserId);
        await db.put(DATA_STORE_NAME, data_ref.current, storage_key);
        await db.put(DELETED_IDS_STORE_NAME, deleted_ids_ref.current, storage_key);
        saveLocalSnapshotTimestamp(currentUserId);

        const latestProfile = data_ref.current.profiles.find(
          (p) => p.id === currentUserId,
        );
        if (latestProfile) {
          updateOfflineProfileSnapshot(latestProfile);
        }
      } catch (err) {
        console.error("Failed to flush local snapshot:", err);
      }
    }

    const persisted = await requestPersistentStorage();
    const shellRes = await warmAppShellCache();
    const summary = await getLocalDataSummaryForUser(currentUserId);

    return {
      ok: true,
      syncedToCloud,
      persisted,
      appShellCached: shellRes.ok,
      summary,
    };
  }, [raw_manual_sync]);

  // Persist deleted_ids to IndexedDB whenever it changes
  React.useEffect(() => {
    const save_deleted_ids_to_db = async () => {
      if (is_data_loading || admin_viewing_user_id) return; // Don't save while viewing another user
      try {
        const db = await get_db();
        const storage_key = get_app_data_key(user?.id || null);
        await db.put(DELETED_IDS_STORE_NAME, deleted_ids, storage_key);
      } catch (err) {
        console.error("Failed to save deleted_ids to IndexedDB:", err);
      }
    };
    save_deleted_ids_to_db();
  }, [deleted_ids, user?.id, is_data_loading, admin_viewing_user_id]);

  // Auto-sync local changes to cloud via push-first incremental path (only changed records)
  React.useEffect(() => {
    if (
      is_remote_origin_syncing_ref.current ||
      is_restoring_backup_ref.current ||
      is_data_loading
    ) {
      return;
    }
    const has_deleted_ids = Object.values(deleted_ids).some(
      (arr) => arr.length > 0,
    );
    const has_queued_dirty = hasDirtyRecordsInMap(dirty_records_ref.current);
    if (
      (is_dirty || has_queued_dirty || has_deleted_ids) &&
      is_auto_sync_enabled &&
      !is_sync_paused &&
      is_online &&
      user &&
      sync_status !== "syncing" &&
      sync_status !== "error" &&
      !is_sync_running_ref.current()
    ) {
      const timer = setTimeout(() => {
        if (is_remote_origin_syncing_ref.current || is_sync_paused_ref.current) {
          return;
        }
        void raw_push_local_changes({
          reason: "حفظ التعديلات المحلية تلقائياً",
          explicitDirtyOnly: true,
        }).catch((err) => console.warn("Auto push handled:", err));
      }, SYNC_CONFIG.AUTO_PUSH_DEBOUNCE_MS);
      return () => clearTimeout(timer);
    }
  }, [
    is_dirty,
    deleted_ids,
    is_auto_sync_enabled,
    is_sync_paused,
    is_online,
    is_data_loading,
    user?.id,
    sync_status,
    raw_push_local_changes,
  ]);

  // Recover automatically from transient sync errors once connectivity is restored
  React.useEffect(() => {
    const handleOnlineRestored = () => {
      had_offline_gap_ref.current = true;
      if (sync_status_val_ref.current === "error") {
        set_sync_status("synced");
      }
      if (
        !user?.id ||
        is_sync_paused_ref.current ||
        !is_auto_sync_enabled_ref.current ||
        admin_viewing_user_id_ref.current ||
        is_sync_running_ref.current()
      ) {
        return;
      }
      const hasPendingDeletes = Object.values(
        deleted_ids_val_ref.current || {},
      ).some((arr: any) => Array.isArray(arr) && arr.length > 0);
      const hasPendingLocal =
        is_dirty_val_ref.current ||
        hasDirtyRecordsInMap(dirty_records_ref.current) ||
        hasPendingDeletes ||
        (data_ref.current?.documents || []).some(
          (d) => d.local_state === "pending_upload",
        );

      if (hasPendingLocal) {
        const officeId = effective_user_id_val_ref.current || user.id;
        void (async () => {
          if (officeId) {
            await flushPendingBackupUnblockDeletions(officeId);
          }
          await raw_manual_sync({
            mode: "bidirectional",
            force: true,
            reason: "مزامنة تلقائية للتغييرات المحلية بعد عودة الإنترنت",
          });
        })().catch((err) => console.warn("Reconnect sync handled:", err));
      }
    };

    const handleServiceWorkerMessage = (event: MessageEvent) => {
      if (event.data?.type !== "TRIGGER_BACKGROUND_SYNC") return;
      if (
        !is_online_ref.current ||
        !user?.id ||
        is_sync_paused_ref.current ||
        admin_viewing_user_id_ref.current ||
        is_sync_running_ref.current()
      ) {
        return;
      }
      void raw_manual_sync({
        mode: "bidirectional",
        force: true,
        reason: "مزامنة خلفية تلقائية عند توفر الاتصال",
      }).catch((err) => console.warn("Background sync message handled:", err));
    };

    const handleOfficeBackupRestored = async (event: Event) => {
      const detail = (event as CustomEvent)?.detail || {};
      const restoredOfficeIds: string[] = Array.isArray(detail.officeIds)
        ? detail.officeIds
        : [];
      const currentOfficeId =
        effective_user_id_val_ref.current || user?.id || "";
      if (!user?.id || !currentOfficeId) return;
      if (
        restoredOfficeIds.length > 0 &&
        !restoredOfficeIds.includes(currentOfficeId) &&
        !restoredOfficeIds.includes(user.id)
      ) {
        return;
      }
      try {
        if (detail.restoredAt) {
          localStorage.setItem(
            `office_last_handled_restore_${user.id}_${currentOfficeId}`,
            String(detail.restoredAt),
          );
        }
      } catch {
        // ignore
      }
      const emptyDel = get_initial_deleted_ids();
      deleted_ids_val_ref.current = emptyDel;
      set_deleted_ids(emptyDel);
      try {
        const db = await get_db();
        const storage_key = get_app_data_key(user.id);
        await db.put(DELETED_IDS_STORE_NAME, emptyDel, storage_key);
      } catch {
        // ignore
      }
      clearSyncCursor(user.id, currentOfficeId);
      setTimeout(() => {
        if (!is_online_ref.current || is_sync_paused_ref.current) return;
        void raw_fetch_and_refresh_ref.current?.({
          forceFull: true,
          immediate: true,
          reason: "تحديث بيانات المكتب فور استعادة النسخة الاحتياطية",
        }).catch((err) => console.warn("Office restore refresh handled:", err));
      }, 150);
    };

    window.addEventListener("app:online_restored", handleOnlineRestored);
    window.addEventListener(
      "app:office_backup_restored",
      handleOfficeBackupRestored as EventListener,
    );
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener(
        "message",
        handleServiceWorkerMessage,
      );
    }
    return () => {
      window.removeEventListener("app:online_restored", handleOnlineRestored);
      window.removeEventListener(
        "app:office_backup_restored",
        handleOfficeBackupRestored as EventListener,
      );
      if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener(
          "message",
          handleServiceWorkerMessage,
        );
      }
    };
  }, [user?.id, raw_manual_sync]);

  const is_local_empty = React.useMemo(() => {
    return (
      data.clients.length === 0 &&
      data.admin_tasks.length === 0 &&
      data.appointments.length === 0 &&
      data.accounting_entries.length === 0 &&
      data.invoices.length === 0 &&
      data.documents.length === 0
    );
  }, [data]);

  const all_sessions = React.useMemo(() => {
    const hierarchical = filtered_clients.flatMap((c) =>
      c.cases.flatMap((cs) =>
        cs.stages.flatMap((st) =>
          enrichStageSessionsWithFollowUps(st, cs.stages).map((s) => ({
            ...s,
            client_id: c.id,
            client_name: s.client_name || c.name,
            opponent_name: s.opponent_name || cs.opponent_name,
            case_id: cs.id,
            case_subject: cs.subject,
            case_status: (cs.status || "active") as "active" | "closed" | "on_hold",
            case_number: s.case_number || st.case_number || cs.subject || cs.id,
            court: s.court || st.court || "غير محدد",
            stage_id: s.stage_id || st.id,
            stage_decision_date: st.decision_date,
            is_postponed: Boolean(s.is_postponed) || Boolean(s.next_session_date),
          })),
        ),
      ),
    );
    const seenIds = new Set(hierarchical.map((s) => s.id));
    const standalone = (filtered_data.standalone_sessions || [])
      .filter((s) => !seenIds.has(s.id))
      .map((s) => ({
        ...s,
        court: s.court || "غير محدد",
        is_postponed: Boolean(s.is_postponed) || Boolean(s.next_session_date),
      }));
    return filterSessionsForUser(
      [...hierarchical, ...standalone],
      current_user_permissions,
      current_user_profile,
      visibility_state.effectiveViewMode,
      effective_user_id,
    );
  }, [
    filtered_clients,
    filtered_data.standalone_sessions,
    current_user_permissions,
    current_user_profile,
    visibility_state.effectiveViewMode,
    effective_user_id,
  ]);

  const unpostponed_sessions = React.useMemo(() => {
    return all_sessions.filter(
      (s) =>
        !s.is_postponed &&
        !s.stage_decision_date &&
        !s.next_session_date &&
        s.case_status !== "on_hold" &&
        s.case_status !== "closed",
    );
  }, [all_sessions]);

  // Alert for unpostponed today's sessions after 12:00 PM
  const unpostponed_alert_tracker = React.useRef<{
    date: string;
    count: number;
  }>({ date: "", count: 0 });

  React.useEffect(() => {
    const check_unpostponed_today_sessions = () => {
      const now = new Date();
      // Only check if time is past 12:00 PM (noon)
      if (now.getHours() < 12) return;

      const today_str = to_input_date_string(now);
      const todays_unpostponed = unpostponed_sessions.filter((s) =>
        is_today(s.date),
      );
      const count = todays_unpostponed.length;

      if (count === 0) {
        // If all today's sessions have been postponed/decided, clear any active alert
        set_realtime_alerts((prev) =>
          prev.filter((a) => a.type !== "unpostponed"),
        );
        return;
      }

      // If we haven't already alerted for today's date and count
      if (
        unpostponed_alert_tracker.current.date !== today_str ||
        unpostponed_alert_tracker.current.count !== count
      ) {
        unpostponed_alert_tracker.current = { date: today_str, count };

        const session_text =
          count === 1
            ? "جلسة واحدة اليوم لم ترحّل"
            : count === 2
            ? "جلسان اليوم لم ترحّلا"
            : count >= 3 && count <= 10
            ? `${count} جلسات اليوم لم ترحّل`
            : `${count} جلسة اليوم لم ترحّل`;

        set_realtime_alerts((prev) => [
          ...prev.filter((a) => a.type !== "unpostponed"),
          {
            id: Date.now(),
            message: `تنبيه بعد 12:00 ظهراً: يوجد ${session_text} بعد إلى جلسة قادمة.`,
            type: "unpostponed",
          },
        ]);
      }
    };

    check_unpostponed_today_sessions();

    // Check periodically every minute
    const intervalId = setInterval(check_unpostponed_today_sessions, 60000);
    return () => clearInterval(intervalId);
  }, [unpostponed_sessions]);

  const notified_approval_keys_ref = React.useRef<Set<string>>(new Set());

  React.useEffect(() => {
    notified_approval_keys_ref.current.clear();
    set_user_approval_alerts([]);
  }, [user?.id]);

  // Notify Platform Admin on pending account activations and Office Manager on activated assistants wanting to join office
  React.useEffect(() => {
    if (!user?.id || is_data_loading || (!is_admin && !current_user_profile)) return;

    const newAlerts: RealtimeAlert[] = [];
    const activeKeys = new Set<string>();
    const baseId = Date.now() * 100;

    if (is_admin) {
      const pendingPlatform = (data.profiles || []).filter(
        (p) => p.role !== "admin" && !p.is_approved && p.is_active !== false,
      );
      pendingPlatform.forEach((p, idx) => {
        const key = `admin:${p.id}`;
        activeKeys.add(key);
        if (!notified_approval_keys_ref.current.has(key)) {
          notified_approval_keys_ref.current.add(key);
          newAlerts.push({
            id: baseId + idx,
            type: "userApproval",
            message: p.lawyer_id
              ? `مساعد جديد (${p.full_name}) سجل للانضمام لمكتب محامٍ وبانتظار تفعيل حسابه من إدارة المنصة.`
              : `حساب جديد (${p.full_name}) بانتظار التفعيل من إدارة المنصة.`,
          });
        }
      });
    } else if (
      current_user_profile &&
      !current_user_profile.lawyer_id &&
      canLawyerManageAssistants(current_user_profile, data.profiles).allowed
    ) {
      const waitingOfficeAcceptance = (data.profiles || []).filter(
        (p) =>
          p.lawyer_id === current_user_profile.id &&
          p.is_approved &&
          p.is_active !== false &&
          !isAssistantAcceptedByLawyer(p, p.permissions),
      );
      waitingOfficeAcceptance.forEach((p, idx) => {
        const key = `lawyer:${p.id}`;
        activeKeys.add(key);
        if (!notified_approval_keys_ref.current.has(key)) {
          notified_approval_keys_ref.current.add(key);
          newAlerts.push({
            id: baseId + idx,
            type: "userApproval",
            message: `المساعد الجديد (${p.full_name}) تم تفعيل حسابه ويرغب الدخول إلى مكتبك. يمكنك قبوله ومنحه الصلاحيات وإضافته للمكتب من الإعدادات ← إدارة المساعدين.`,
          });
        }
      });
    }

    // Prune resolved keys so future re-requests can notify again cleanly
    for (const trackedKey of Array.from(notified_approval_keys_ref.current)) {
      if (!activeKeys.has(trackedKey)) {
        notified_approval_keys_ref.current.delete(trackedKey);
      }
    }

    if (newAlerts.length > 0) {
      set_user_approval_alerts((prev) => [...prev, ...newAlerts]);
    }
  }, [
    user?.id,
    is_admin,
    is_data_loading,
    current_user_profile,
    data.profiles,
  ]);

  // Check for appointment reminders and trigger alerts
  React.useEffect(() => {
    const check_appointment_reminders = () => {
      const appointmentsList = data.appointments;
      if (!appointmentsList || appointmentsList.length === 0) return;

      const now = new Date();
      const nowMs = now.getTime();
      const newAlerts: Appointment[] = [];
      const notifiedApptIds: string[] = [];

      appointmentsList.forEach((apt) => {
        if (apt.completed || apt.notified) return;
        if (!apt.date || !apt.time) return;

        const datePart = apt.date.includes("T")
          ? apt.date.split("T")[0]
          : apt.date;
        const dateTokens = datePart.split("-");
        const timeTokens = apt.time.split(":");

        if (dateTokens.length < 3 || timeTokens.length < 2) return;

        const year = parseInt(dateTokens[0], 10);
        const month = parseInt(dateTokens[1], 10);
        const day = parseInt(dateTokens[2], 10);
        const hour = parseInt(timeTokens[0], 10);
        const minute = parseInt(timeTokens[1], 10);

        if (
          isNaN(year) ||
          isNaN(month) ||
          isNaN(day) ||
          isNaN(hour) ||
          isNaN(minute)
        )
          return;

        const aptDate = new Date(year, month - 1, day, hour, minute, 0, 0);
        const aptMs = aptDate.getTime();

        const reminderMins =
          typeof apt.reminder_time_in_minutes === "number"
            ? apt.reminder_time_in_minutes
            : 15;
        const reminderMs = aptMs - reminderMins * 60 * 1000;

        // Trigger if current time has reached/passed the reminder time,
        // AND not passed appointment time by more than 3 hours.
        if (nowMs >= reminderMs && nowMs <= aptMs + 3 * 60 * 60 * 1000) {
          newAlerts.push(apt);
          notifiedApptIds.push(apt.id);
        }
      });

      if (newAlerts.length > 0) {
        set_triggered_alerts((prev) => {
          const existingIds = new Set(prev.map((a) => a.id));
          const filteredNew = newAlerts.filter((a) => !existingIds.has(a.id));
          if (filteredNew.length === 0) return prev;
          return [...prev, ...filteredNew];
        });

        set_data((prev) => {
          const updatedApps = prev.appointments.map((a) =>
            notifiedApptIds.includes(a.id)
              ? {
                  ...a,
                  notified: true,
                  updated_at: new Date().toISOString(),
                }
              : a,
          );
          return { ...prev, appointments: updatedApps };
        });

        // Browser Native Push Notification fallback
        if (typeof window !== "undefined" && "Notification" in window) {
          if (Notification.permission === "granted") {
            newAlerts.forEach((a) => {
              try {
                new Notification("⏰ تذكير بموعد: " + a.title, {
                  body: `الموعد الساعة ${a.time} - المسند إليه: ${
                    a.assignee || "غير محدد"
                  }`,
                  icon: "/favicon.ico",
                  dir: "rtl",
                  lang: "ar",
                });
              } catch (e) {
                console.error("Browser notification error:", e);
              }
            });
          }
        }
      }
    };

    check_appointment_reminders();
    const intervalId = setInterval(check_appointment_reminders, 10000); // Check every 10 seconds
    return () => clearInterval(intervalId);
  }, [data.appointments]);

  const downloading_doc_ids_ref = React.useRef<Set<string>>(new Set());

  const download_document_file = React.useCallback(async (doc: CaseDocument) => {
    if (!doc.storage_path) return null;
    if (downloading_doc_ids_ref.current.has(doc.id)) return null;
    downloading_doc_ids_ref.current.add(doc.id);

    try {
      const db = await get_db();
      const supabase = get_supabase_client();
      // Check IndexedDB cache first to avoid re-downloading existing files
      const existingLocalFile = await db.get(DOCS_FILES_STORE_NAME, doc.id);
      if (
        existingLocalFile &&
        typeof existingLocalFile.size === "number" &&
        existingLocalFile.size > 0 &&
        (!doc.size || existingLocalFile.size === doc.size)
      ) {
        if (doc.local_state !== "synced") {
          // Use set_data (NOT set_full_data) because local_state is device-local only
          set_data((prev) => ({
            ...prev,
            documents: prev.documents.map((d) =>
              d.id === doc.id ? { ...d, local_state: "synced" } : d,
            ),
          }));
        }
        if (supabase && user?.id && effective_user_id && doc.storage_path) {
          void (async () => {
            const ok = await recordDocumentDeliveryReceipt({
              supabase,
              officeOwnerId: effective_user_id,
              userId: user.id,
              docId: doc.id,
              userName: current_user_profile?.full_name || user.email,
            });
            if (ok) {
              const cleared = await cleanup_expired_cloud_documents(
                supabase,
                effective_user_id,
                undefined,
                { targetDocIds: [doc.id] },
              );
              if (cleared.length > 0) {
                set_data((prev) => ({
                  ...prev,
                  documents: prev.documents.map((d) =>
                    d.id === doc.id ? { ...d, storage_path: "" } : d,
                  ),
                }));
              }
            }
          })();
        }
        return existingLocalFile;
      }

      if (!supabase) return null;

      set_data((prev) => ({
        ...prev,
        documents: prev.documents.map((d) =>
          d.id === doc.id ? { ...d, local_state: "downloading" } : d,
        ),
      }));

      const { data: blobData, error } = await supabase.storage
        .from("documents")
        .download(doc.storage_path);
      if (error) throw error;
      if (blobData) {
        if (blobData.size === 0) {
          throw new Error("تنزيل الملف تفريغ (0-byte)");
        }
        if (
          blobData.type === "application/json" ||
          blobData.type === "text/plain"
        ) {
          const text = await blobData.text();
          if (text.includes("error") || text.includes("not found")) {
            throw new Error(text);
          }
        }
        const file = new File([blobData], doc.name, { type: doc.type });
        await db.put(DOCS_FILES_STORE_NAME, file, doc.id);

        // Device-local state update does NOT set is_dirty
        set_data((prev) => ({
          ...prev,
          documents: prev.documents.map((d) =>
            d.id === doc.id ? { ...d, local_state: "synced" } : d,
          ),
        }));

        if (user?.id && effective_user_id) {
          void (async () => {
            const ok = await recordDocumentDeliveryReceipt({
              supabase,
              officeOwnerId: effective_user_id,
              userId: user.id,
              docId: doc.id,
              userName: current_user_profile?.full_name || user.email,
            });
            if (ok) {
              const cleared = await cleanup_expired_cloud_documents(
                supabase,
                effective_user_id,
                undefined,
                { targetDocIds: [doc.id] },
              );
              if (cleared.length > 0) {
                set_data((prev) => ({
                  ...prev,
                  documents: prev.documents.map((d) =>
                    d.id === doc.id ? { ...d, storage_path: "" } : d,
                  ),
                }));
              }
            }
          })();
        }
        return file;
      }
    } catch (e: any) {
      const errStr = String(e?.message || e?.error || e).toLowerCase();
      const isNotFound =
        errStr.includes("object not found") ||
        errStr.includes("storageapierror") ||
        e?.statusCode === "404";
      if (!isNotFound) {
        console.error("Error downloading document:", e);
      }
      if (isNotFound) {
        // Cloud copy was removed (admin-configured retention expiry or delivered to all users);
        // never delete the local record or show a destructive error for expired docs.
        const currentSettings = await fetchCloudDocumentRetentionSettings(
          get_supabase_client(),
        ).catch(() => null);
        const days = currentSettings?.retention_days;
        if (isDocumentExpiredForCloud(doc, Date.now(), days)) {
          set_data((prev) => ({
            ...prev,
            documents: prev.documents.map((d) =>
              d.id === doc.id
                ? { ...d, storage_path: "", local_state: "synced" }
                : d,
            ),
          }));
          return null;
        }
      }
      set_data((prev) => ({
        ...prev,
        documents: prev.documents.map((d) =>
          d.id === doc.id ? { ...d, local_state: "error" } : d,
        ),
      }));
    } finally {
      downloading_doc_ids_ref.current.delete(doc.id);
    }
    return null;
  }, [user?.id, user?.email, effective_user_id, current_user_profile?.full_name]);

  // Background downloader for remote documents
  React.useEffect(() => {
    if (!is_online || is_data_loading || is_sync_paused) return;

    const pending_docs = data.documents.filter(
      (d) =>
        d.local_state === "pending_download" &&
        !downloading_doc_ids_ref.current.has(d.id),
    );

    if (pending_docs.length > 0) {
      const next_doc = pending_docs[0];
      const timer = setTimeout(() => {
        void download_document_file(next_doc);
      }, 3000);

      return () => clearTimeout(timer);
    }
  }, [
    data.documents,
    is_online,
    is_data_loading,
    is_sync_paused,
    download_document_file,
  ]);

  const get_document_file = React.useCallback(async (id: string) => {
    const db = await get_db();
    return await db.get(DOCS_FILES_STORE_NAME, id);
  }, []);

  const delete_document = React.useCallback(
    async (doc: CaseDocument | string, options?: { localOnly?: boolean }) => {
      if (!current_user_permissions.can_delete_document) {
        console.warn("Unauthorized attempt to delete document blocked.");
        return;
      }

      const id = typeof doc === "string" ? doc : doc.id;
      const targetDoc =
        typeof doc === "string"
          ? data_ref.current.documents.find((d) => d.id === id)
          : doc;

      if (targetDoc && user?.id) {
        logActivity(
          user.id,
          "DELETE",
          "document",
          id,
          `حذف وثيقة: ${targetDoc.name || id}`,
        );
      }

      // Delete from local IndexedDB immediately
      try {
        const db = await get_db();
        await db.delete(DOCS_FILES_STORE_NAME, id);
      } catch (e) {
        console.error("Failed to delete local document file:", e);
      }

      if (options?.localOnly) {
        // Isolate local-archive deletions from Supabase cloud state & sync queue
        set_data((prev) => ({
          ...prev,
          documents: prev.documents.filter((d) => d.id !== id),
        }));
        return;
      }

      if (targetDoc) {
        set_deleted_ids((p) => ({
          ...p,
          documents: p.documents.includes(id)
            ? p.documents
            : [...p.documents, id],
          document_paths:
            targetDoc.storage_path &&
            !p.document_paths.includes(targetDoc.storage_path)
              ? [...p.document_paths, targetDoc.storage_path]
              : p.document_paths,
        }));
      }

      set_full_data((prev) => ({
        ...prev,
        documents: prev.documents.filter((d) => d.id !== id),
      }));
    },
    [set_full_data, current_user_permissions.can_delete_document, user?.id],
  );

  const add_documents = React.useCallback(
    async (
      case_id: string,
      files: FileList | File[] | CaseDocument[],
      options?: { localOnly?: boolean },
    ): Promise<CaseDocument[]> => {
      const isFileList =
        typeof FileList !== "undefined" && files instanceof FileList;
      const isFileArray =
        Array.isArray(files) && files.length > 0 && files[0] instanceof File;

      if (isFileList || isFileArray) {
        const fileItems = isFileList
          ? Array.from(files as FileList)
          : (files as File[]);
        const new_docs: CaseDocument[] = [];
        const db = await get_db();
        const isLocalOnly = Boolean(options?.localOnly);

        for (let i = 0; i < fileItems.length; i++) {
          const file = fileItems[i];
          const id = generateId("doc");
          const extension = file.name.includes(".")
            ? file.name.split(".").pop()
            : "";
          const storage_path = isLocalOnly
            ? ""
            : `${effective_user_id}/${case_id}/${id}${extension ? "." + extension : ""}`;

          const nowIso = new Date().toISOString();

          const new_doc: CaseDocument = {
            id,
            case_id,
            user_id: effective_user_id || "",
            name: file.name,
            type: file.type || "application/octet-stream",
            size: file.size,
            added_at: nowIso,
            storage_path,
            local_state: isLocalOnly ? "synced" : "pending_upload",
            updated_at: nowIso,
          };

          // Save file binary to local IndexedDB
          await db.put(DOCS_FILES_STORE_NAME, file, id);

          new_docs.push(new_doc);
        }

        if (isLocalOnly) {
          set_data((prev) => ({
            ...prev,
            documents: [...prev.documents, ...new_docs],
          }));
        } else {
          mark_dirty_records(
            "case_documents",
            new_docs.map((d) => d.id),
          );
          set_full_data((prev) => ({
            ...prev,
            documents: [...prev.documents, ...new_docs],
          }));
        }
        return new_docs;
      } else {
        const docList = files as CaseDocument[];
        if (options?.localOnly) {
          set_data((prev) => ({
            ...prev,
            documents: [...prev.documents, ...docList],
          }));
        } else {
          mark_dirty_records(
            "case_documents",
            docList.map((d) => d.id),
          );
          set_full_data((prev) => ({
            ...prev,
            documents: [...prev.documents, ...docList],
          }));
        }
        return docList;
      }
    },
    [effective_user_id, set_full_data],
  );

  const update_document_file = React.useCallback(
    async (
      doc_id: string,
      file: File,
      options?: { localOnly?: boolean },
    ): Promise<CaseDocument | null> => {
      const db = await get_db();
      await db.put(DOCS_FILES_STORE_NAME, file, doc_id);
      const nowIso = new Date().toISOString();
      const isLocalOnly = Boolean(options?.localOnly);
      let updatedDoc: CaseDocument | null = null;

      const applyUpdate = (prev: AppData) => ({
        ...prev,
        documents: prev.documents.map((d) => {
          if (d.id !== doc_id) return d;
          updatedDoc = {
            ...d,
            name: file.name || d.name,
            type: file.type || d.type || "application/octet-stream",
            size: file.size,
            local_state: isLocalOnly ? "synced" : "pending_upload",
            updated_at: nowIso,
          };
          return updatedDoc;
        }),
      });

      if (isLocalOnly) {
        set_data(applyUpdate);
      } else {
        mark_dirty_records("case_documents", [doc_id]);
        set_full_data(applyUpdate);
      }

      if (!updatedDoc) {
        const existing = data_ref.current.documents.find((d) => d.id === doc_id);
        if (existing) {
          updatedDoc = {
            ...existing,
            name: file.name || existing.name,
            type: file.type || existing.type || "application/octet-stream",
            size: file.size,
            local_state: isLocalOnly ? "synced" : "pending_upload",
            updated_at: nowIso,
          };
        }
      }

      return updatedDoc;
    },
    [set_full_data, mark_dirty_records],
  );

  const move_document = React.useCallback(
    async (
      doc_id: string,
      target_case_id: string,
      file?: File,
      options?: { localOnly?: boolean },
    ): Promise<CaseDocument | null> => {
      if (file) {
        const db = await get_db();
        await db.put(DOCS_FILES_STORE_NAME, file, doc_id);
      }
      const nowIso = new Date().toISOString();
      const isLocalOnly = Boolean(options?.localOnly);
      let movedDoc: CaseDocument | null = null;

      const applyMove = (prev: AppData) => ({
        ...prev,
        documents: prev.documents.map((d) => {
          if (d.id !== doc_id) return d;
          movedDoc = {
            ...d,
            case_id: target_case_id,
            name: file?.name || d.name,
            type: file?.type || d.type || "application/octet-stream",
            size: file ? file.size : d.size,
            local_state: isLocalOnly ? "synced" : d.local_state,
            updated_at: nowIso,
          };
          return movedDoc;
        }),
      });

      if (isLocalOnly) {
        set_data(applyMove);
      } else {
        mark_dirty_records("case_documents", [doc_id]);
        set_full_data(applyMove);
      }

      if (!movedDoc) {
        const existing = data_ref.current.documents.find((d) => d.id === doc_id);
        if (existing) {
          movedDoc = {
            ...existing,
            case_id: target_case_id,
            name: file?.name || existing.name,
            type: file?.type || existing.type || "application/octet-stream",
            size: file ? file.size : existing.size,
            local_state: isLocalOnly ? "synced" : existing.local_state,
            updated_at: nowIso,
          };
        }
      }

      return movedDoc;
    },
    [set_full_data, mark_dirty_records],
  );

  const data_ref = React.useRef(data);
  data_ref.current = data;
  const filtered_data_ref = React.useRef(filtered_data);
  filtered_data_ref.current = filtered_data;
  const deleted_ids_ref = React.useRef(deleted_ids);
  deleted_ids_ref.current = deleted_ids;
  const is_data_loading_ref = React.useRef(is_data_loading);
  is_data_loading_ref.current = is_data_loading;
  const is_archive_mutating_ref = React.useRef(false);
  const suppress_auto_archive_until_ref = React.useRef(0);

  const notify_archive_sync_completed = React.useCallback(
    (summary: ArchiveSyncSummary | null, folderName?: string | null) => {
      if (folderName !== undefined) {
        set_auto_archive_folder_name(folderName);
      }
      set_last_auto_archive_sync_summary(summary);
      if (!summary) {
        if (folderName === null) {
          set_auto_archive_sync_status("idle");
        }
        return;
      }
      set_last_auto_archive_sync_at(
        summary.completedAt || new Date().toISOString(),
      );
      if (summary.abortedReason || summary.failedCount > 0) {
        set_auto_archive_sync_status("error");
      } else if (
        summary.needsDeletionConfirmation ||
        (summary.pendingDeletions && summary.pendingDeletions.length > 0)
      ) {
        set_auto_archive_sync_status("needs_confirmation");
      } else if (summary.conflictCount > 0) {
        set_auto_archive_sync_status("conflict");
      } else {
        set_auto_archive_sync_status("synced");
      }
    },
    [],
  );

  const trigger_auto_archive_sync = React.useCallback(
    async (options?: {
      requestPermissionIfNeeded?: boolean;
    }): Promise<ArchiveSyncSummary | null> => {
      if (admin_viewing_user_id || is_data_loading_ref.current) {
        return null;
      }

      if (!isFileSystemAccessSupported() || isEmbeddedIframe()) {
        set_auto_archive_sync_status("unsupported");
        return null;
      }

      const officeKey = effective_user_id || "local";
      const savedHandle = await loadArchiveDirectoryHandle(officeKey);
      if (!savedHandle) {
        set_auto_archive_folder_name(null);
        set_auto_archive_sync_status("idle");
        return null;
      }

      set_auto_archive_folder_name(savedHandle.name);
      const adapter = new BrowserFsaArchiveAdapter(savedHandle);
      let perm = await adapter.checkPermission("readwrite");
      if (perm !== "granted" && options?.requestPermissionIfNeeded) {
        perm = await adapter.requestPermission("readwrite");
      }
      if (perm !== "granted") {
        set_auto_archive_sync_status("needs_permission");
        return null;
      }

      const lockOutcome = await runWithArchiveSyncLock(officeKey, async () => {
        set_auto_archive_sync_status("syncing");
        is_archive_mutating_ref.current = true;
        try {
          let docsShadow: CaseDocument[] = [...filtered_data_ref.current.documents];
          const deletedShadow = [...(deleted_ids_ref.current?.documents || [])];

          const appBridge: AppDocumentBridge = {
            getClients: () => filtered_data_ref.current.clients,
            getDocuments: () => docsShadow,
            getDeletedDocIds: () => deletedShadow,
            getDocumentFile: async (docId: string) => {
              // Local-only read: NEVER re-download files from Supabase cloud during archive sync
              return await get_document_file(docId);
            },
            addDocumentFromDisk: async (caseId: string, file: File) => {
              const created = await add_documents(caseId, [file], {
                localOnly: true,
              });
              const first = created[0];
              if (!first) {
                throw new Error("فشل إنشاء سجل الوثيقة داخل التطبيق.");
              }
              docsShadow = [...docsShadow, first];
              return first;
            },
            updateDocumentFromDisk: async (docId: string, file: File) => {
              const updated = await update_document_file(docId, file, {
                localOnly: true,
              });
              if (updated) {
                docsShadow = docsShadow.map((d) =>
                  d.id === docId ? updated : d,
                );
              }
              return updated;
            },
            moveOrRenameDocumentInApp: async (
              docId: string,
              targetCaseId: string,
              file?: File,
            ) => {
              const moved = await move_document(docId, targetCaseId, file, {
                localOnly: true,
              });
              if (moved) {
                docsShadow = docsShadow.map((d) => (d.id === docId ? moved : d));
              }
              return moved;
            },
            deleteDocumentFromApp: async (doc: CaseDocument) => {
              await delete_document(doc, { localOnly: true });
              docsShadow = docsShadow.filter((d) => d.id !== doc.id);
              if (!deletedShadow.includes(doc.id)) {
                deletedShadow.push(doc.id);
              }
            },
          };

          const stateStore = new IndexedDbArchiveStateStore(officeKey);
          const result = await runLocalArchiveSync({
            adapter,
            appBridge,
            stateStore,
            isAppDataLoading: is_data_loading_ref.current,
            resumeIfPending: true,
            confirmDeletions: true,
          });
          notify_archive_sync_completed(result, savedHandle.name);
          return result;
        } catch (err) {
          console.error("Automatic archive sync failed:", err);
          set_auto_archive_sync_status("error");
          return null;
        } finally {
          suppress_auto_archive_until_ref.current = Date.now() + 1800;
          is_archive_mutating_ref.current = false;
        }
      });

      return lockOutcome.skipped ? null : lockOutcome.result;
    },
    [
      admin_viewing_user_id,
      effective_user_id,
      get_document_file,
      add_documents,
      update_document_file,
      move_document,
      delete_document,
      notify_archive_sync_completed,
    ],
  );

  // Refresh saved archive folder name/permission state whenever office changes or auto-sync toggles
  React.useEffect(() => {
    let mounted = true;
    const checkArchiveState = async () => {
      if (!isFileSystemAccessSupported() || isEmbeddedIframe()) {
        if (mounted) set_auto_archive_sync_status("unsupported");
        return;
      }
      const officeKey = effective_user_id || "local";
      const savedHandle = await loadArchiveDirectoryHandle(officeKey);
      if (!mounted) return;
      if (!savedHandle) {
        set_auto_archive_folder_name(null);
        set_auto_archive_sync_status("idle");
        return;
      }
      set_auto_archive_folder_name(savedHandle.name);
      const adapter = new BrowserFsaArchiveAdapter(savedHandle);
      const perm = await adapter.checkPermission("readwrite");
      if (!mounted) return;
      if (perm !== "granted") {
        set_auto_archive_sync_status("needs_permission");
      } else {
        set_auto_archive_sync_status((prev) =>
          prev === "needs_permission" || prev === "unsupported" ? "idle" : prev,
        );
      }
    };
    checkArchiveState();
    return () => {
      mounted = false;
    };
  }, [effective_user_id, is_auto_archive_sync_enabled]);

  // Signature of app documents & client/case folders for reactive auto-archive sync
  const archive_watch_signature = React.useMemo(() => {
    const folders = filtered_data.clients
      .map(
        (c) =>
          `${c.id}:${c.name}[${(c.cases || []).map((cs) => `${cs.id}:${buildCaseArchiveFolderName(cs)}`).join(",")}]`,
      )
      .join("|");
    const docs = filtered_data.documents
      .map(
        (d) =>
          `${d.id}:${d.case_id}:${d.name}:${d.size}:${d.updated_at || ""}:${d.local_state || ""}`,
      )
      .join("|");
    const deletedDocs = (deleted_ids.documents || []).join(",");
    return `${folders}::${docs}::${deletedDocs}`;
  }, [filtered_data.clients, filtered_data.documents, deleted_ids.documents]);

  // Reactive sync when documents/cases change in the app (debounced)
  React.useEffect(() => {
    if (
      !is_auto_archive_sync_enabled ||
      is_data_loading ||
      admin_viewing_user_id
    ) {
      return;
    }
    if (
      is_archive_mutating_ref.current ||
      Date.now() < suppress_auto_archive_until_ref.current
    ) {
      return;
    }

    const timer = setTimeout(() => {
      trigger_auto_archive_sync({ requestPermissionIfNeeded: false });
    }, 1500);

    return () => clearTimeout(timer);
  }, [
    is_auto_archive_sync_enabled,
    is_data_loading,
    admin_viewing_user_id,
    archive_watch_signature,
    trigger_auto_archive_sync,
  ]);

  // Periodic & window-focus sync to pick up manual file changes inside the local folder
  React.useEffect(() => {
    if (
      !is_auto_archive_sync_enabled ||
      is_data_loading ||
      admin_viewing_user_id
    ) {
      return;
    }

    let focusTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleSync = () => {
      if (focusTimer) clearTimeout(focusTimer);
      focusTimer = setTimeout(() => {
        if (
          typeof document === "undefined" ||
          document.visibilityState === "visible"
        ) {
          trigger_auto_archive_sync({ requestPermissionIfNeeded: false });
        }
      }, 800);
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        scheduleSync();
      }
    };

    const intervalId = setInterval(() => {
      if (
        typeof document === "undefined" ||
        document.visibilityState === "visible"
      ) {
        trigger_auto_archive_sync({ requestPermissionIfNeeded: false });
      }
    }, 20000);

    if (typeof window !== "undefined") {
      window.addEventListener("focus", scheduleSync);
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibility);
    }

    return () => {
      if (focusTimer) clearTimeout(focusTimer);
      clearInterval(intervalId);
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", scheduleSync);
      }
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibility);
      }
    };
  }, [
    is_auto_archive_sync_enabled,
    is_data_loading,
    admin_viewing_user_id,
    trigger_auto_archive_sync,
  ]);

  const postpone_session = React.useCallback(
    (session_id: string, next_date: string, reason: string): string | null => {
      if (!current_user_permissions.can_postpone_session) {
        return "ليس لديك صلاحية ترحيل الجلسات.";
      }

      const normalized_next_date = to_input_date_string(next_date);
      if (!normalized_next_date) {
        return "التاريخ المحدد غير صالح.";
      }

      const generatedFollowUpSessionId = generateId("session");
      const generatedRolloverStageId = generateId("stage");

      const preview = postponeSessionInAppData({
        data: data_ref.current,
        sessionId: session_id,
        nextDate: normalized_next_date,
        reason,
        permissions: current_user_permissions,
        profile: current_user_profile,
        effectiveUserId: effective_user_id,
        userId: user?.id || null,
        followUpSessionId: generatedFollowUpSessionId,
        newStageId: generatedRolloverStageId,
      });

      if (preview.error) {
        return preview.error;
      }

      if (!preview.postponed) {
        return null;
      }

      set_full_data((prev) => {
        const result = postponeSessionInAppData({
          data: prev,
          sessionId: session_id,
          nextDate: normalized_next_date,
          reason,
          permissions: current_user_permissions,
          profile: current_user_profile,
          effectiveUserId: effective_user_id,
          userId: user?.id || null,
          followUpSessionId: generatedFollowUpSessionId,
          newStageId: generatedRolloverStageId,
        });
        return result.postponed ? result.nextData : prev;
      });

      mark_dirty_records(
        "sessions",
        preview.mutatedSessionIds && preview.mutatedSessionIds.length > 0
          ? preview.mutatedSessionIds
          : [session_id],
      );
      if (preview.mutatedStageIds && preview.mutatedStageIds.length > 0) {
        mark_dirty_records("stages", preview.mutatedStageIds);
      }
      return null;
    },
    [
      set_full_data,
      mark_dirty_records,
      current_user_permissions,
      current_user_profile,
      effective_user_id,
      user?.id,
    ],
  );

  const rollover_stages = React.useCallback(
    (requestItems: RolloverStageRequestItem[], targetYear: number) => {
      const ownerUserId = effective_user_id || user?.id || "";
      const performedBy = user?.id || "";
      const performedByName =
        current_user_profile?.full_name || user?.email || "مدير النظام";

      let result: any = { success: false, error: "فشل تنفيذ التدوير" };
      set_full_data((prev) => {
        const res = executeCaseRolloverInAppData({
          data: prev,
          items: requestItems,
          targetYear,
          permissions: current_user_permissions,
          profile: current_user_profile,
          effectiveUserId: effective_user_id,
          userId: user?.id,
        });
        result = res;
        if (res.success && res.nextData) {
          if (res.dirtyRolloverIds && res.dirtyRolloverIds.length > 0) {
            mark_dirty_records("stage_rollovers", res.dirtyRolloverIds);
          }
          if (res.dirtyStageIds && res.dirtyStageIds.length > 0) {
            mark_dirty_records("stages", res.dirtyStageIds);
          }
          if (res.dirtySessionIds && res.dirtySessionIds.length > 0) {
            mark_dirty_records("sessions", res.dirtySessionIds);
          }
          return res.nextData;
        }
        return prev;
      });
      return result;
    },
    [
      set_full_data,
      mark_dirty_records,
      effective_user_id,
      user?.id,
      current_user_profile,
      current_user_permissions,
    ],
  );

  return {
    ...filtered_data,
    admin_tasks: view_filtered_admin_tasks,
    clients: filtered_clients,
    assistant_view_mode,
    set_assistant_view_mode,
    visibility_state,
    rollover_stages,
    stage_rollovers: data.stage_rollovers || [],
    fetch_guarded_record: fetch_guarded_record_from_supabase,
    can_access_record: (
      table: "admin_tasks" | "sessions" | "clients" | "cases" | "stages",
      record: any,
    ) =>
      canAccessSpecificRecord({
        table,
        record,
        permissions: current_user_permissions,
        profile: current_user_profile,
        expectedOfficeOwnerId: effective_user_id,
      }),
    sync_status: sync_status,
    manual_sync: manual_sync,
    cancel_sync: cancel_sync,
    is_sync_paused: is_sync_paused,
    last_sync_error: last_sync_error,
    is_dirty: is_dirty,
    is_data_loading: is_data_loading,
    is_update_available,
    sync_log: sync_log,
    clear_sync_log: () => set_sync_log([]),
    is_local_empty: is_local_empty,
    effective_user_id: effective_user_id,
    permissions: current_user_permissions,
    user_id: user?.id || "",
    user: user,
    is_online: is_online,
    is_auto_sync_enabled: is_auto_sync_enabled,
    set_auto_sync_enabled: set_auto_sync_enabled,
    is_auto_archive_sync_enabled,
    set_auto_archive_sync_enabled,
    auto_archive_sync_status,
    auto_archive_folder_name,
    last_auto_archive_sync_at,
    last_auto_archive_sync_summary,
    trigger_auto_archive_sync,
    notify_archive_sync_completed,
    is_auto_backup_enabled: is_auto_backup_enabled,
    set_auto_backup_enabled: set_auto_backup_enabled,
    admin_tasks_layout: admin_tasks_layout,
    set_admin_tasks_layout: set_admin_tasks_layout,
    location_order: location_order,
    set_location_order: set_location_order,
    current_user_profile: current_user_profile,
    set_full_data: set_full_data,
    restore_user_backup: restore_user_backup,
    save_local_snapshot_now: save_local_snapshot_now,
    fetch_and_refresh: fetch_and_refresh,
    triggered_alerts: triggered_alerts,
    dismiss_alert: (id: string) =>
      set_triggered_alerts((p) => p.filter((a) => a.id !== id)),
    realtime_alerts: realtime_alerts,
    dismiss_realtime_alert: (id: number) =>
      set_realtime_alerts((p) => p.filter((a) => a.id !== id)),
    user_approval_alerts: user_approval_alerts,
    dismiss_user_approval_alert: (id: number) =>
      set_user_approval_alerts((p) => p.filter((a) => a.id !== id)),
    admin_viewing_user_id,
    set_admin_viewing_user_id,
    addVoiceTask: async (
      blob: Blob,
      title: string,
      recipientIds: string[]
    ) => {
      if (!user) return;
      const supabase = get_supabase_client();
      if (!supabase) return;

      const taskId = generateId();
      const storagePath = `${user.id}/${taskId}.webm`;
      
      // 1. Upload to Storage
      await supabase.storage.from("voice_tasks").upload(storagePath, blob);
      
      // 2. Insert Task
      await supabase.from("voice_tasks").insert({
        id: taskId,
        sender_id: user.id,
        title: title,
        storage_path: storagePath,
      });
      
      // 3. Insert Recipients
      const recipients = recipientIds.map(rId => ({
        voice_task_id: taskId,
        recipient_id: rId,
      }));
      await supabase.from("voice_task_recipients").insert(recipients);
      
      // Refresh
      await fetch_and_refresh();
    },
    set_clients: (clients: any) => {
      set_full_data((prev) => {
        const next_clients =
          typeof clients === "function" ? clients(prev.clients) : clients;
        const dirtyClientIds: string[] = [];
        const dirtyCaseIds: string[] = [];
        const dirtyStageIds: string[] = [];
        const dirtySessionIds: string[] = [];

        const stripClientChildren = ({ cases: _cases, ...rest }: any) => rest;
        const stripCaseChildren = ({ stages: _stages, ...rest }: any) => rest;
        const stripStageChildren = ({ sessions: _sessions, ...rest }: any) => rest;

        // Compare own fields per entity level so editing 1 session NEVER marks parent stage/case/client dirty
        const updated_clients = next_clients.map((c: any) => {
          const prev_c = prev.clients.find((pc) => pc.id === c.id);
          if (prev_c && prev_c === c) return c;

          const clientSelfChanged =
            !prev_c ||
            JSON.stringify(stripClientChildren(prev_c)) !==
              JSON.stringify(stripClientChildren(c));

          if (clientSelfChanged) {
            dirtyClientIds.push(c.id);
            if (user?.id) {
              const action = !prev_c ? "CREATE" : "UPDATE";
              const details = !prev_c
                ? `إضافة موكل: ${c.name}`
                : `تعديل بيانات موكل: ${c.name}`;
              logActivity(user.id, action, "client", c.id, details);
            }
          }

          const updated_cases = (c.cases || []).map((ca: any) => {
            const prev_ca = prev_c?.cases?.find((pca: any) => pca.id === ca.id);
            if (prev_ca && prev_ca === ca) return ca;

            const caseSelfChanged =
              !prev_ca ||
              JSON.stringify(stripCaseChildren(prev_ca)) !==
                JSON.stringify(stripCaseChildren(ca));

            if (caseSelfChanged) {
              dirtyCaseIds.push(ca.id);
            }

            const updated_stages = (ca.stages || []).map((st: any) => {
              const prev_st = prev_ca?.stages?.find(
                (pst: any) => pst.id === st.id,
              );
              if (prev_st && prev_st === st) return st;

              const stageSelfChanged =
                !prev_st ||
                JSON.stringify(stripStageChildren(prev_st)) !==
                  JSON.stringify(stripStageChildren(st));

              if (stageSelfChanged) {
                dirtyStageIds.push(st.id);
              }

              const updated_sessions = (st.sessions || []).map((se: any) => {
                const prev_se = prev_st?.sessions?.find(
                  (pse: any) => pse.id === se.id,
                );
                if (!prev_se || JSON.stringify(prev_se) !== JSON.stringify(se)) {
                  dirtySessionIds.push(se.id);
                  return {
                    ...se,
                    updated_at: getMonotonicUpdatedAtIso(
                      prev_se?.updated_at,
                      se.updated_at,
                    ),
                  };
                }
                return se;
              });

              return {
                ...st,
                sessions: updated_sessions,
                updated_at: stageSelfChanged
                  ? getMonotonicUpdatedAtIso(prev_st?.updated_at, st.updated_at)
                  : (prev_st?.updated_at ?? st.updated_at),
              };
            });

            return {
              ...ca,
              stages: updated_stages,
              updated_at: caseSelfChanged
                ? getMonotonicUpdatedAtIso(prev_ca?.updated_at, ca.updated_at)
                : (prev_ca?.updated_at ?? ca.updated_at),
            };
          });

          return {
            ...c,
            cases: updated_cases,
            updated_at: clientSelfChanged
              ? getMonotonicUpdatedAtIso(prev_c?.updated_at, c.updated_at)
              : (prev_c?.updated_at ?? c.updated_at),
          };
        });

        mark_dirty_records("clients", dirtyClientIds);
        mark_dirty_records("cases", dirtyCaseIds);
        mark_dirty_records("stages", dirtyStageIds);
        mark_dirty_records("sessions", dirtySessionIds);
        return { ...prev, clients: updated_clients };
      });
    },
    set_admin_tasks: (tasks: any) => {
      const now = new Date().toISOString();
      set_full_data((prev) => {
        const next_tasks =
          typeof tasks === "function" ? tasks(prev.admin_tasks) : tasks;
        const dirtyTaskIds: string[] = [];
        const updated_tasks = next_tasks.map((t: any) => {
          const prev_t = prev.admin_tasks.find((pt) => pt.id === t.id);
          if (!prev_t || JSON.stringify(prev_t) !== JSON.stringify(t)) {
            dirtyTaskIds.push(t.id);
            if (user?.id) {
              const action = !prev_t ? "CREATE" : "UPDATE";
              const details = !prev_t ? `إضافة مهمة: ${t.task}` : `تعديل مهمة: ${t.task}`;
              logActivity(user.id, action, "admin_task", t.id, details);
            }
            return { ...t, updated_at: now };
          }
          return t;
        });
        mark_dirty_records("admin_tasks", dirtyTaskIds);
        return { ...prev, admin_tasks: updated_tasks };
      });
    },
    set_appointments: (appointments: any) => {
      const now = new Date().toISOString();
      set_full_data((prev) => {
        const next_apps =
          typeof appointments === "function"
            ? appointments(prev.appointments)
            : appointments;
        const dirtyAppIds: string[] = [];
        const updated_apps = next_apps.map((a: any) => {
          const prev_a = prev.appointments.find((pa) => pa.id === a.id);
          if (!prev_a || JSON.stringify(prev_a) !== JSON.stringify(a)) {
            dirtyAppIds.push(a.id);
            if (user?.id) {
              const action = !prev_a ? "CREATE" : "UPDATE";
              const details = !prev_a ? `إضافة موعد: ${a.title}` : `تعديل موعد: ${a.title}`;
              logActivity(user.id, action, "appointment", a.id, details);
            }
            return { ...a, updated_at: now };
          }
          return a;
        });
        mark_dirty_records("appointments", dirtyAppIds);
        return { ...prev, appointments: updated_apps };
      });
    },
    set_accounting_entries: (entries: any) => {
      const now = new Date().toISOString();
      set_full_data((prev) => {
        const next_entries =
          typeof entries === "function"
            ? entries(prev.accounting_entries)
            : entries;
        const dirtyEntryIds: string[] = [];
        const updated_entries = next_entries.map((e: any) => {
          const prev_e = prev.accounting_entries.find((pe) => pe.id === e.id);
          if (!prev_e || JSON.stringify(prev_e) !== JSON.stringify(e)) {
            dirtyEntryIds.push(e.id);
            return { ...e, updated_at: now };
          }
          return e;
        });
        mark_dirty_records("accounting_entries", dirtyEntryIds);
        return { ...prev, accounting_entries: updated_entries };
      });
    },
    set_invoices: (invoices: any) => {
      const now = new Date().toISOString();
      const stripInvoiceItems = ({ items: _items, ...rest }: any) => rest;
      set_full_data((prev) => {
        const next_invoices =
          typeof invoices === "function" ? invoices(prev.invoices) : invoices;
        const dirtyInvIds: string[] = [];
        const dirtyItemIds: string[] = [];
        const updated_invoices = next_invoices.map((i: any) => {
          const prev_i = prev.invoices.find((pi) => pi.id === i.id);
          if (prev_i && prev_i === i) return i;

          const invSelfChanged =
            !prev_i ||
            JSON.stringify(stripInvoiceItems(prev_i)) !==
              JSON.stringify(stripInvoiceItems(i));
          if (invSelfChanged) {
            dirtyInvIds.push(i.id);
          }

          const updated_items = (i.items || []).map((it: any) => {
            const prev_it = prev_i?.items?.find((pit: any) => pit.id === it.id);
            if (!prev_it || JSON.stringify(prev_it) !== JSON.stringify(it)) {
              if (it?.id) dirtyItemIds.push(String(it.id));
              return { ...it, updated_at: now };
            }
            return it;
          });

          return {
            ...i,
            items: updated_items,
            updated_at: invSelfChanged ? now : (prev_i?.updated_at ?? i.updated_at),
          };
        });
        mark_dirty_records("invoices", dirtyInvIds);
        mark_dirty_records("invoice_items", dirtyItemIds);
        return { ...prev, invoices: updated_invoices };
      });
    },
    set_assistants: (assistants: any) => {
      set_full_data((prev) => {
        const next_assistants =
          typeof assistants === "function"
            ? assistants(prev.assistants)
            : assistants;
        const assistantMap = new Map<string, string | { name: string; user_id?: string }>();
        const assistantNames: string[] = [];
        for (const rawItem of next_assistants as any[]) {
          const normalized: { name: string; user_id?: string } =
            typeof rawItem === "string"
              ? { name: rawItem, user_id: effective_user_id || "" }
              : rawItem;
          const name = String(normalized?.name || "بدون اسم");
          if (!assistantMap.has(name)) {
            assistantMap.set(name, normalized);
            assistantNames.push(name);
          }
        }
        mark_dirty_records("assistants", assistantNames);
        const updated_assistants = Array.from(assistantMap.values());
        return { ...prev, assistants: updated_assistants };
      });
    },
    set_profiles: (profiles: any) => {
      set_full_data((prev) => ({
        ...prev,
        profiles:
          typeof profiles === "function" ? profiles(prev.profiles) : profiles,
      }));
    },
    set_site_finances: (finances: any) => {
      const now = new Date().toISOString();
      set_full_data((prev) => {
        const next_finances =
          typeof finances === "function"
            ? finances(prev.site_finances)
            : finances;
        const dirtyFinanceIds: string[] = [];
        const updated_finances = next_finances.map((f: any) => {
          const prev_f = prev.site_finances.find((pf) => pf.id === f.id);
          if (!prev_f || JSON.stringify(prev_f) !== JSON.stringify(f)) {
            if (f?.id !== undefined && f?.id !== null) {
              dirtyFinanceIds.push(String(f.id));
            }
            return { ...f, updated_at: now };
          }
          return f;
        });
        mark_dirty_records("site_finances", dirtyFinanceIds);
        return { ...prev, site_finances: updated_finances };
      });
    },
    unfiltered_data: data,
    all_sessions,
    unpostponed_sessions,
    export_data: () => {
      try {
        const exportPayload = isAssistantProfile(current_user_profile)
          ? {
              ...filtered_data,
              clients: filtered_clients,
              admin_tasks: view_filtered_admin_tasks,
            }
          : filtered_data;
        const data_str = JSON.stringify(exportPayload, null, 2);
        const blob = new Blob([data_str], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `lawyer_backup_${new Date().toISOString().split("T")[0]}.json`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
        return true;
      } catch (e) {
        console.error("Export failed:", e);
        return false;
      }
    },
    delete_client: (id: string) => {
      if (!current_user_permissions.can_delete_client) return;
      const client = data.clients.find((c) => c.id === id);
      if (client && user?.id) {
        logActivity(user.id, "DELETE", "client", id, `حذف موكل: ${client.name}`);
      }
      set_deleted_ids((prev) => ({ ...prev, clients: [...prev.clients, id] }));
      set_full_data((prev) => ({
        ...prev,
        clients: prev.clients.filter((c) => c.id !== id),
      }));
    },
    delete_case: (client_id: string, case_id: string) => {
      if (!current_user_permissions.can_delete_case) return;
      const client = data.clients.find((c) => c.id === client_id);
      const caseItem = client?.cases.find((cs) => cs.id === case_id);
      if (caseItem && user?.id) {
        logActivity(user.id, "DELETE", "case", case_id, `حذف قضية: ${caseItem.subject || case_id}`);
      }
      set_deleted_ids((prev) => ({ ...prev, cases: [...prev.cases, case_id] }));
      set_full_data((prev) => ({
        ...prev,
        clients: prev.clients.map((c) =>
          c.id === client_id
            ? {
                ...c,
                cases: c.cases.filter((cs) => cs.id !== case_id),
              }
            : c,
        ),
      }));
    },
    delete_stage: (client_id: string, case_id: string, stage_id: string) => {
      if (!current_user_permissions.can_delete_case) return;
      set_deleted_ids((prev) => ({
        ...prev,
        stages: [...prev.stages, stage_id],
      }));
      set_full_data((prev) => ({
        ...prev,
        clients: prev.clients.map((c) =>
          c.id === client_id
            ? {
                ...c,
                cases: c.cases.map((cs) =>
                  cs.id === case_id
                    ? {
                        ...cs,
                        stages: cs.stages.filter((st) => st.id !== stage_id),
                      }
                    : cs,
                ),
              }
            : c,
        ),
      }));
    },
    delete_session: async (
      client_id: string,
      case_id: string,
      stage_id: string,
      session_id: string,
    ) => {
      if (!current_user_permissions.can_delete_session) return;
      // 1. Audit log
      const client = data.clients.find((c) => c.id === client_id);
      const caseItem = client?.cases.find((cs) => cs.id === case_id);
      const stage = caseItem?.stages.find((st) => st.id === stage_id);
      const session = stage?.sessions.find((s) => s.id === session_id);
      if (
        session &&
        !canAccessSpecificRecord({
          table: "sessions",
          record: session,
          permissions: current_user_permissions,
          profile: current_user_profile,
          expectedOfficeOwnerId: effective_user_id,
        })
      ) {
        return;
      }
      if (session && user?.id) {
        logActivity(
          user.id,
          "DELETE",
          "session",
          session_id,
          `حذف جلسة: ${session.date || ""} (قضية: ${caseItem?.subject || case_id})`,
        );
      }

      // 2. Immediate local React state update
      set_deleted_ids((prev) => ({
        ...prev,
        sessions: [...(prev.sessions || []), session_id],
      }));
      set_full_data((prev) => ({
        ...prev,
        clients: prev.clients.map((c) =>
          c.id === client_id
            ? {
                ...c,
                cases: c.cases.map((cs) =>
                  cs.id === case_id
                    ? {
                        ...cs,
                        stages: cs.stages.map((st) =>
                          st.id === stage_id
                            ? {
                                ...st,
                                sessions: st.sessions.filter(
                                  (s) => s.id !== session_id,
                                ),
                              }
                            : st,
                        ),
                      }
                    : cs,
                ),
              }
            : c,
        ),
      }));

      // 3. Immediately persist updated deleted_ids to IndexedDB (sync engine handles atomic single deletion & tombstone log)
      try {
        const db = await get_db();
        const storage_key = get_app_data_key(user?.id || null);
        const current_del =
          (await db.get(DELETED_IDS_STORE_NAME, storage_key)) ||
          get_initial_deleted_ids();
        if (!current_del.sessions) current_del.sessions = [];
        if (!current_del.sessions.includes(session_id)) {
          current_del.sessions.push(session_id);
          await db.put(DELETED_IDS_STORE_NAME, current_del, storage_key);
        }
      } catch (idbErr) {
        console.error("Failed to persist session deletion to IndexedDB:", idbErr);
      }
    },
    delete_admin_task: (id: string) => {
      if (!current_user_permissions.can_delete_admin_task) return;
      const task = data.admin_tasks.find((t) => t.id === id);
      if (
        task &&
        !canAccessSpecificRecord({
          table: "admin_tasks",
          record: task,
          permissions: current_user_permissions,
          profile: current_user_profile,
          expectedOfficeOwnerId: effective_user_id,
        })
      ) {
        return;
      }
      if (task && user?.id) {
        logActivity(user.id, "DELETE", "admin_task", id, `حذف مهمة: ${task.task}`);
      }
      set_deleted_ids((prev) => ({
        ...prev,
        admin_tasks: [...prev.admin_tasks, id],
      }));
      set_full_data((prev) => ({
        ...prev,
        admin_tasks: prev.admin_tasks.filter((t) => t.id !== id),
      }));
    },
    delete_appointment: (id: string) => {
      if (
        !current_user_permissions.can_view_agenda ||
        !current_user_permissions.can_delete_admin_task
      ) {
        return;
      }
      const appt = data.appointments.find((a) => a.id === id);
      if (appt && user?.id) {
        logActivity(user.id, "DELETE", "appointment", id, `حذف موعد: ${appt.title}`);
      }
      set_deleted_ids((prev) => ({
        ...prev,
        appointments: [...prev.appointments, id],
      }));
      set_full_data((prev) => ({
        ...prev,
        appointments: prev.appointments.filter((a) => a.id !== id),
      }));
    },
    delete_accounting_entry: (id: string) => {
      if (!current_user_permissions.can_delete_financial_entry) return;
      const entry = data.accounting_entries.find((e) => e.id === id);
      if (entry && user?.id) {
        logActivity(
          user.id,
          "DELETE",
          "accounting_entry",
          id,
          `حذف قيد محاسبي: ${entry.description} (${entry.amount.toLocaleString()} ل.س)`,
        );
      }
      set_deleted_ids((prev) => ({
        ...prev,
        accounting_entries: [...prev.accounting_entries, id],
      }));
      set_full_data((prev) => ({
        ...prev,
        accounting_entries: prev.accounting_entries.filter((e) => e.id !== id),
      }));
    },
    delete_invoice: (id: string) => {
      if (!current_user_permissions.can_manage_invoices) return;
      const inv = data.invoices.find((i) => i.id === id);
      if (inv && user?.id) {
        logActivity(user.id, "DELETE", "invoice", id, `حذف فاتورة: ${inv.client_name} (${inv.id})`);
      }
      set_deleted_ids((prev) => ({
        ...prev,
        invoices: [...prev.invoices, id],
      }));
      set_full_data((prev) => ({
        ...prev,
        invoices: prev.invoices.filter((i) => i.id !== id),
      }));
    },
    delete_assistant: (name: string) => {
      if (isAssistantProfile(current_user_profile)) return;
      set_deleted_ids((prev) => ({
        ...prev,
        assistants: [...prev.assistants, name],
      }));
      set_full_data((prev) => ({
        ...prev,
        assistants: prev.assistants.filter((a) => {
          if (typeof a === "string") return a !== name;
          return a.name !== name;
        }),
      }));
    },
    delete_site_finance_entry: (id: number) => {
      if (current_user_profile?.role !== "admin") return;
      set_deleted_ids((prev) => ({
        ...prev,
        site_finances: [...prev.site_finances, id.toString()],
      }));
      set_full_data((prev) => ({
        ...prev,
        site_finances: prev.site_finances.filter((f) => f.id !== id),
      }));
    },
    delete_document,
    whatsapp_share_data,
    set_whatsapp_share_data,
    share_via_whatsapp,
    add_documents,
    update_document_file,
    move_document,
    download_document_file,
    get_document_file,
    deleted_ids,
    postpone_session,
    toggle_case_hold: (case_id: string) => {
      let currentStatus: string = "active";
      let targetClient: Client | undefined;
      for (const cl of data.clients) {
        const found = cl.cases.find((cs) => cs.id === case_id);
        if (found) {
          currentStatus = found.status || "active";
          targetClient = cl;
          break;
        }
      }
      const newStatus = currentStatus === "on_hold" ? "active" : "on_hold";
      if (targetClient && user?.id) {
        logActivity(
          user.id,
          "UPDATE",
          "case",
          case_id,
          newStatus === "on_hold" ? "وقف متابعة القضية" : "استئناف متابعة القضية",
        );
      }
      const nowIso = new Date().toISOString();
      mark_dirty_records("cases", [case_id]);
      set_full_data((prev) => ({
        ...prev,
        clients: prev.clients.map((c) => {
          const hasCase = c.cases.some((cs) => cs.id === case_id);
          if (!hasCase) return c;
          return {
            ...c,
            cases: c.cases.map((cs) =>
              cs.id === case_id
                ? {
                    ...cs,
                    status: newStatus as any,
                    updated_at: nowIso,
                  }
                : cs,
            ),
          };
        }),
      }));
      return newStatus;
    },
    audit_logs: data.audit_logs || [],
    log_activity: async (action: string, entity_type: string, entity_id?: string, details?: string) => {
      if (user?.id) {
        logActivity(user.id, action, entity_type, entity_id, details);
      }
    },
  };
};
