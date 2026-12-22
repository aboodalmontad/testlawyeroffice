import {
  AppData,
  Case,
  Client,
  DeletedIds,
  Permissions,
  Profile,
  Session,
  Stage,
} from "../types";
import {
  getCalendarYearFromDate,
  safe_revive_date,
  to_input_date_string,
} from "./dateUtils";
import { generateId } from "./idUtils";
import { canAccessSpecificRecord } from "./visibilityControl";
import {
  computeSyncRecordHash,
  deduplicateRecordsById,
  isDocumentExpiredForCloud,
  isLocalRecordDirtyAgainstLedger,
  SyncedRecordStamp,
  SyncExecutionMode,
} from "./smartSync";

export type SyncRunResult = "completed" | "cancelled" | "skipped" | "error";

export interface SyncRunTracker {
  beginRun: () => number | null;
  cancelAll: () => void;
  isActiveRun: (runId: number) => boolean;
  finishRun: (runId: number) => void;
  isRunning: () => boolean;
}

export const createSyncRunTracker = (): SyncRunTracker => {
  let currentRunId = 0;
  let running = false;

  return {
    beginRun: () => {
      if (running) return null;
      currentRunId += 1;
      running = true;
      return currentRunId;
    },
    cancelAll: () => {
      currentRunId += 1;
      running = false;
    },
    isActiveRun: (runId: number) => running && currentRunId === runId,
    finishRun: (runId: number) => {
      if (currentRunId === runId) {
        running = false;
      }
    },
    isRunning: () => running,
  };
};

export const getMonotonicUpdatedAtIso = (
  ...existingTimestamps: Array<Date | string | number | undefined | null>
): string => {
  let maxPrevMs = 0;
  for (const ts of existingTimestamps) {
    if (ts === undefined || ts === null || ts === "") continue;
    const ms =
      typeof ts === "number"
        ? ts
        : safe_revive_date(ts).getTime();
    if (Number.isFinite(ms) && ms > maxPrevMs) {
      maxPrevMs = ms;
    }
  }
  const nowMs = Date.now();
  const nextMs = Math.max(nowMs, maxPrevMs > 0 ? maxPrevMs + 2000 : nowMs);
  return new Date(nextMs).toISOString();
};

export interface PostponeSessionParams {
  data: AppData;
  sessionId: string;
  nextDate: string;
  reason: string;
  permissions?: Permissions;
  profile?: Profile | null;
  effectiveUserId?: string | null;
  userId?: string | null;
  followUpSessionId?: string;
  newStageId?: string;
}

export interface PostponeSessionResult {
  nextData: AppData;
  postponed: boolean;
  error: string | null;
  createdStageId?: string | null;
  mutatedStageIds?: string[];
  createdSessionId?: string | null;
  mutatedSessionIds?: string[];
}

const normalizeCourtName = (court?: string | null): string =>
  String(court || "")
    .replace(/\s+/g, " ")
    .trim();

const getStageCalendarYear = (stage: Stage): number | null => {
  if (
    typeof stage.stage_year === "number" &&
    Number.isFinite(stage.stage_year) &&
    stage.stage_year > 0
  ) {
    return stage.stage_year;
  }
  const firstSessionYear = getCalendarYearFromDate(stage.first_session_date);
  if (firstSessionYear !== null) {
    return firstSessionYear;
  }
  for (const s of stage.sessions || []) {
    const sessionYear = getCalendarYearFromDate(s?.date);
    if (sessionYear !== null) {
      return sessionYear;
    }
  }
  return null;
};

export const postponeSessionInAppData = ({
  data,
  sessionId,
  nextDate,
  reason,
  permissions,
  profile,
  effectiveUserId,
  userId,
  followUpSessionId,
  newStageId,
}: PostponeSessionParams): PostponeSessionResult => {
  if (permissions && !permissions.can_postpone_session) {
    return {
      nextData: data,
      postponed: false,
      error: "ليس لديك صلاحية ترحيل الجلسات.",
    };
  }

  const normalizedNextDate = to_input_date_string(nextDate);
  if (!normalizedNextDate) {
    return {
      nextData: data,
      postponed: false,
      error: "التاريخ المحدد غير صالح.",
    };
  }

  let foundClient: Client | null = null;
  let foundCase: Case | null = null;
  let foundStage: Stage | null = null;
  let foundSession: Session | null = null;

  for (const client of data.clients || []) {
    for (const caseItem of client.cases || []) {
      for (const stage of caseItem.stages || []) {
        const session = (stage.sessions || []).find((s) => s.id === sessionId);
        if (session) {
          foundClient = client;
          foundCase = caseItem;
          foundStage = stage;
          foundSession = session;
          break;
        }
      }
      if (foundSession) break;
    }
    if (foundSession) break;
  }

  const standaloneMatch =
    !foundSession && Array.isArray(data.standalone_sessions)
      ? data.standalone_sessions.find((s) => s.id === sessionId) || null
      : null;

  const targetSession = foundSession || standaloneMatch;
  if (!targetSession) {
    return {
      nextData: data,
      postponed: false,
      error: "تعذر العثور على الجلسة المطلوب ترحيلها.",
    };
  }

  if (
    permissions &&
    !canAccessSpecificRecord({
      table: "sessions",
      record: targetSession,
      permissions,
      profile: profile || null,
      expectedOfficeOwnerId: effectiveUserId,
    })
  ) {
    return {
      nextData: data,
      postponed: false,
      error: "ليس لديك صلاحية الوصول إلى هذه الجلسة.",
    };
  }

  // Idempotency guard: avoid creating duplicate follow-up sessions if already postponed
  if (targetSession.is_postponed || Boolean(targetSession.next_session_date)) {
    return {
      nextData: data,
      postponed: false,
      error: null,
    };
  }

  const monotonicNow = getMonotonicUpdatedAtIso(
    targetSession.updated_at,
    foundStage?.updated_at,
    foundCase?.updated_at,
    foundClient?.updated_at,
  );

  const resolvedUserId =
    targetSession.user_id || effectiveUserId || userId || undefined;

  const resolvedFollowUpSessionId = followUpSessionId || generateId("session");

  const buildFollowUpSession = (
    base: Session,
    stageId?: string,
    overrides?: Partial<Session>,
  ): Session => ({
    ...base,
    ...overrides,
    id: resolvedFollowUpSessionId,
    date: normalizedNextDate,
    is_postponed: false,
    postponement_reason: reason,
    next_session_date: undefined,
    next_postponement_reason: undefined,
    stage_decision_date: undefined,
    stage_id: stageId || base.stage_id,
    user_id: resolvedUserId,
    updated_at: monotonicNow,
  });

  if (!foundSession && standaloneMatch) {
    const followUp = buildFollowUpSession(standaloneMatch, standaloneMatch.stage_id);
    const nextStandalone = (data.standalone_sessions || []).flatMap((s) =>
      s.id === sessionId
        ? [
            {
              ...s,
              is_postponed: true,
              next_session_date: normalizedNextDate,
              next_postponement_reason: reason,
              updated_at: monotonicNow,
            },
            followUp,
          ]
        : [s],
    );

    return {
      nextData: {
        ...data,
        standalone_sessions: nextStandalone,
      },
      postponed: true,
      error: null,
      createdStageId: null,
      mutatedStageIds: [],
      createdSessionId: followUp.id,
      mutatedSessionIds: [sessionId, followUp.id],
    };
  }

  const originYear =
    getCalendarYearFromDate(foundSession!.date) ??
    getStageCalendarYear(foundStage!);
  const targetYear = getCalendarYearFromDate(normalizedNextDate);
  const isNewCalendarYear =
    originYear !== null && targetYear !== null && targetYear > originYear;

  const markOriginalSessionPostponed = (s: Session): Session =>
    s.id === sessionId
      ? {
          ...s,
          is_postponed: true,
          next_session_date: normalizedNextDate,
          next_postponement_reason: reason,
          updated_at: monotonicNow,
        }
      : s;

  if (!isNewCalendarYear) {
    const followUp = buildFollowUpSession(foundSession!, foundStage!.id);
    const nextClients = (data.clients || []).map((c) =>
      c.id === foundClient!.id
        ? {
            ...c,
            updated_at: monotonicNow,
            cases: (c.cases || []).map((cs) =>
              cs.id === foundCase!.id
                ? {
                    ...cs,
                    updated_at: monotonicNow,
                    stages: (cs.stages || []).map((st) =>
                      st.id === foundStage!.id
                        ? {
                            ...st,
                            updated_at: monotonicNow,
                            sessions: [
                              ...(st.sessions || []).map(markOriginalSessionPostponed),
                              followUp,
                            ],
                          }
                        : st,
                    ),
                  }
                : cs,
            ),
          }
        : c,
    );

    return {
      nextData: {
        ...data,
        clients: nextClients,
      },
      postponed: true,
      error: null,
      createdStageId: null,
      mutatedStageIds: [],
      createdSessionId: followUp.id,
      mutatedSessionIds: [sessionId, followUp.id],
    };
  }

  // Rolling over to a new calendar year: reuse existing target-year continuation stage if present
  // to avoid duplicate stages, otherwise automatically create a new linked Stage within the same Case.
  const caseStages = foundCase!.stages || [];
  const targetCourtNorm = normalizeCourtName(
    foundSession!.court || foundStage!.court,
  );
  const existingTargetStage =
    caseStages.find(
      (st) =>
        st.id !== foundStage!.id &&
        !st.decision_date &&
        st.previous_stage_id === foundStage!.id &&
        getStageCalendarYear(st) === targetYear,
    ) ||
    caseStages.find(
      (st) =>
        st.id !== foundStage!.id &&
        !st.decision_date &&
        getStageCalendarYear(st) === targetYear &&
        normalizeCourtName(st.court) === targetCourtNorm,
    ) ||
    null;

  if (existingTargetStage) {
    const targetCaseNumber =
      existingTargetStage.case_number ||
      foundStage!.case_number ||
      foundSession!.case_number ||
      "";
    const targetCourt =
      foundSession!.court ||
      existingTargetStage.court ||
      foundStage!.court ||
      "";
    const followUp = buildFollowUpSession(foundSession!, existingTargetStage.id, {
      court: targetCourt,
      case_number: targetCaseNumber,
    });

    const nextClients = (data.clients || []).map((c) =>
      c.id === foundClient!.id
        ? {
            ...c,
            updated_at: monotonicNow,
            cases: (c.cases || []).map((cs) =>
              cs.id === foundCase!.id
                ? {
                    ...cs,
                    updated_at: monotonicNow,
                    stages: (cs.stages || []).map((st) => {
                      if (st.id === foundStage!.id) {
                        return {
                          ...st,
                          updated_at: monotonicNow,
                          sessions: (st.sessions || []).map(
                            markOriginalSessionPostponed,
                          ),
                        };
                      }
                      if (st.id === existingTargetStage.id) {
                        return {
                          ...st,
                          updated_at: monotonicNow,
                          sessions: [...(st.sessions || []), followUp],
                        };
                      }
                      return st;
                    }),
                  }
                : cs,
            ),
          }
        : c,
    );

    return {
      nextData: {
        ...data,
        clients: nextClients,
      },
      postponed: true,
      error: null,
      createdStageId: null,
      mutatedStageIds: [],
      createdSessionId: followUp.id,
      mutatedSessionIds: [sessionId, followUp.id],
    };
  }

  const resolvedNewStageId = newStageId || generateId("stage");
  const inheritedCaseNumber =
    foundStage!.case_number || foundSession!.case_number || "";
  const resolvedCourt = foundSession!.court || foundStage!.court || "";
  const followUp = buildFollowUpSession(foundSession!, resolvedNewStageId, {
    court: resolvedCourt,
    case_number: inheritedCaseNumber,
  });

  const newStage: Stage = {
    id: resolvedNewStageId,
    case_id: foundCase!.id,
    court: resolvedCourt,
    case_number: inheritedCaseNumber,
    stage_year: targetYear!,
    previous_stage_id: foundStage!.id,
    first_session_date: normalizedNextDate,
    sessions: [followUp],
    updated_at: monotonicNow,
    user_id:
      foundStage!.user_id ||
      foundCase!.user_id ||
      foundClient!.user_id ||
      resolvedUserId,
  };

  const nextClients = (data.clients || []).map((c) =>
    c.id === foundClient!.id
      ? {
          ...c,
          updated_at: monotonicNow,
          cases: (c.cases || []).map((cs) =>
            cs.id === foundCase!.id
              ? {
                  ...cs,
                  updated_at: monotonicNow,
                  stages: (cs.stages || []).flatMap((st) =>
                    st.id === foundStage!.id
                      ? [
                          {
                            ...st,
                            updated_at: monotonicNow,
                            sessions: (st.sessions || []).map(
                              markOriginalSessionPostponed,
                            ),
                          },
                          newStage,
                        ]
                      : [st],
                  ),
                }
              : cs,
          ),
        }
      : c,
  );

  return {
    nextData: {
      ...data,
      clients: nextClients,
    },
    postponed: true,
    error: null,
    createdStageId: newStage.id,
    mutatedStageIds: [newStage.id],
    createdSessionId: followUp.id,
    mutatedSessionIds: [sessionId, followUp.id],
  };
};

export const mergeNonConflictingRecordFields = (
  localItem: any,
  remoteItem: any,
): any => {
  if (!localItem || !remoteItem) return localItem || remoteItem;
  const merged = { ...remoteItem, ...localItem };
  if (Array.isArray(localItem.tasks) || Array.isArray(remoteItem.tasks)) {
    const taskMap = new Map<string, any>();
    (remoteItem.tasks || []).forEach((t: any) =>
      taskMap.set(String(t?.id || Math.random()), t),
    );
    (localItem.tasks || []).forEach((t: any) => {
      const id = String(t?.id || Math.random());
      const existing = taskMap.get(id);
      if (
        !existing ||
        safe_revive_date(t.updated_at || 0).getTime() >=
          safe_revive_date(existing.updated_at || 0).getTime()
      ) {
        taskMap.set(id, t);
      }
    });
    merged.tasks = Array.from(taskMap.values());
  }
  if (Array.isArray(localItem.notes) || Array.isArray(remoteItem.notes)) {
    const combinedNotes = new Set([
      ...(remoteItem.notes || []),
      ...(localItem.notes || []),
    ]);
    merged.notes = Array.from(combinedNotes);
  }
  return merged;
};

const hasSessionDiverged = (localItem: any, remoteItem: any): boolean => {
  return (
    Boolean(localItem?.is_postponed) !== Boolean(remoteItem?.is_postponed) ||
    (localItem?.next_session_date || "") !== (remoteItem?.next_session_date || "") ||
    (localItem?.next_postponement_reason || "") !==
      (remoteItem?.next_postponement_reason || "") ||
    (localItem?.postponement_reason || "") !==
      (remoteItem?.postponement_reason || "") ||
    (localItem?.date || "") !== (remoteItem?.date || "") ||
    (localItem?.assignee || "") !== (remoteItem?.assignee || "")
  );
};

export interface DiffFlatTableParams {
  key: string;
  localItems: any[];
  remoteItems: any[];
  deletedIdsSet?: Set<string>;
  parentDeletedCheck?: (localItem: any) => boolean;
  remoteDeletionIdsSet: Set<string>;
  uploadedDocIds?: string[];
  excludedDocIdsSet?: Set<string>;
  getItemId?: (item: any) => any;
  syncMode?: SyncExecutionMode;
  syncedVersions?: Record<string, SyncedRecordStamp>;
  dirtyIdsSet?: Set<string>;
}

export const diffFlatTableForSync = ({
  key,
  localItems,
  remoteItems,
  deletedIdsSet,
  parentDeletedCheck,
  remoteDeletionIdsSet,
  uploadedDocIds = [],
  excludedDocIdsSet,
  getItemId = (item: any) => (typeof item === "string" ? item : item?.id ?? item?.name),
  syncMode = "full",
  syncedVersions,
  dirtyIdsSet,
}: DiffFlatTableParams): { itemsToUpsert: any[]; mergedItems: any[] } => {
  const dedupedRemoteItems = deduplicateRecordsById(key, remoteItems || []);
  const localMap = new Map<any, any>(localItems.map((i) => [getItemId(i), i]));
  const remoteMap = new Map<any, any>(
    dedupedRemoteItems.map((i) => [getItemId(i), i]),
  );
  const finalMergedItems = new Map<any, any>();
  const itemsToUpsert: any[] = [];

  for (const localItem of localItems) {
    const id = getItemId(localItem);

    if (key === "case_documents") {
      const state = localItem.local_state;
      const isUnuploadedState =
        state === "pending_upload" ||
        state === "error" ||
        (Boolean(state) &&
          state !== "synced" &&
          state !== "pending_download" &&
          state !== "downloading");
      if (isUnuploadedState && !uploadedDocIds.includes(localItem.id)) {
        finalMergedItems.set(localItem.id, localItem);
        continue;
      }
    }

    if (parentDeletedCheck && parentDeletedCheck(localItem)) {
      continue;
    }

    const remoteItem = remoteMap.get(id);
    if (remoteItem) {
      const localDate = safe_revive_date(localItem.updated_at || 0).getTime();
      const remoteDate = safe_revive_date(remoteItem.updated_at || 0).getTime();

      if (localDate > remoteDate) {
        // Local is strictly newer (either newer unpushed local edit OR stale older remote replica arrived)
        // Never overwrite newer local record with an older remote record
        const localIsDirty =
          Boolean(dirtyIdsSet?.has(String(id))) ||
          (syncedVersions
            ? isLocalRecordDirtyAgainstLedger(key, localItem, syncedVersions)
            : true);
        if (localIsDirty) {
          itemsToUpsert.push(localItem);
        }
        finalMergedItems.set(id, localItem);
      } else if (remoteDate > localDate) {
        const localIsDirty =
          Boolean(dirtyIdsSet?.has(String(id))) ||
          (syncedVersions
            ? isLocalRecordDirtyAgainstLedger(key, localItem, syncedVersions)
            : false);

        if (localIsDirty) {
          // Optimistic locking: local has unpushed edits while server advanced.
          // Merge non-conflicting fields and assign monotonic timestamp to prevent silent overwrite.
          const merged = mergeNonConflictingRecordFields(localItem, remoteItem);
          merged.updated_at = getMonotonicUpdatedAtIso(
            localItem.updated_at,
            remoteItem.updated_at,
          );
          itemsToUpsert.push(merged);
          finalMergedItems.set(id, merged);
          continue;
        }

        const merged = {
          ...localItem,
          ...remoteItem,
          image_url: remoteItem.image_url || localItem.image_url,
          audio_url: remoteItem.audio_url || localItem.audio_url,
          tasks: remoteItem.tasks || localItem.tasks,
          notes: remoteItem.notes || localItem.notes,
        };
        if (key === "case_documents") {
          const remoteCloudCleared =
            !remoteItem.storage_path && Boolean(localItem.storage_path);
          const sameFile =
            (remoteItem.storage_path || "") === (localItem.storage_path || "") &&
            Number(remoteItem.size || 0) === Number(localItem.size || 0);
          if (
            localItem.local_state === "synced" &&
            (sameFile || remoteCloudCleared)
          ) {
            merged.local_state = "synced";
          } else if (!remoteItem.storage_path) {
            merged.local_state = localItem.local_state || "synced";
          } else {
            merged.local_state = "pending_download";
          }
        }
        finalMergedItems.set(id, merged);
      } else {
        const localIsDirty =
          Boolean(dirtyIdsSet?.has(String(id))) ||
          (syncedVersions
            ? isLocalRecordDirtyAgainstLedger(key, localItem, syncedVersions)
            : false);

        // Equal timestamps: check if session postponement/fields diverged (e.g. sub-ms update)
        if (key === "sessions" && hasSessionDiverged(localItem, remoteItem)) {
          if (Boolean(localItem.is_postponed) && !Boolean(remoteItem.is_postponed)) {
            const bumped = {
              ...remoteItem,
              ...localItem,
              updated_at: getMonotonicUpdatedAtIso(
                localItem.updated_at,
                remoteItem.updated_at,
              ),
            };
            itemsToUpsert.push(bumped);
            finalMergedItems.set(id, bumped);
            continue;
          }
          if (Boolean(remoteItem.is_postponed) && !Boolean(localItem.is_postponed) && !localIsDirty) {
            finalMergedItems.set(id, { ...localItem, ...remoteItem });
            continue;
          }
          if (localIsDirty) {
            const bumped = {
              ...remoteItem,
              ...localItem,
              updated_at: getMonotonicUpdatedAtIso(
                localItem.updated_at,
                remoteItem.updated_at,
              ),
            };
            itemsToUpsert.push(bumped);
            finalMergedItems.set(id, bumped);
            continue;
          }
        }

        // Equal timestamps on other tables: only upsert if locally dirty AND hash differs from remote
        if (
          localIsDirty &&
          computeSyncRecordHash(key, localItem) !==
            computeSyncRecordHash(key, remoteItem)
        ) {
          const bumped = {
            ...remoteItem,
            ...localItem,
            updated_at: getMonotonicUpdatedAtIso(
              localItem.updated_at,
              remoteItem.updated_at,
            ),
          };
          itemsToUpsert.push(bumped);
          finalMergedItems.set(id, bumped);
          continue;
        }

        const merged = {
          ...remoteItem,
          ...localItem,
          image_url: localItem.image_url || remoteItem.image_url,
          audio_url: localItem.audio_url || remoteItem.audio_url,
          tasks: localItem.tasks || remoteItem.tasks,
          notes: localItem.notes || remoteItem.notes,
        };
        if (key === "case_documents") {
          const remoteCloudCleared =
            !remoteItem.storage_path && Boolean(localItem.storage_path);
          const sameFile =
            (remoteItem.storage_path || "") === (localItem.storage_path || "") &&
            Number(remoteItem.size || 0) === Number(localItem.size || 0);
          if (
            localItem.local_state === "synced" &&
            (sameFile || remoteCloudCleared)
          ) {
            merged.local_state = "synced";
          } else if (!remoteItem.storage_path) {
            merged.local_state = localItem.local_state || "synced";
          } else {
            merged.local_state =
              localItem.local_state === "synced"
                ? "pending_download"
                : localItem.local_state || "pending_download";
          }
        }
        finalMergedItems.set(id, merged);
      }
    } else {
      const isDeleted =
        Boolean(deletedIdsSet?.has(id)) || remoteDeletionIdsSet.has(id);

      if (!isDeleted) {
        const isJustUploaded =
          key === "case_documents" && uploadedDocIds.includes(localItem.id);
        const isPreviouslyCleanedCloudDoc =
          key === "case_documents" &&
          !isJustUploaded &&
          localItem.local_state === "synced" &&
          !localItem.storage_path &&
          isDocumentExpiredForCloud(localItem);

        if (isPreviouslyCleanedCloudDoc) {
          // Previously synced & intentionally cleaned from cloud after 30 days:
          // keep locally intact and never re-upload empty metadata row.
          finalMergedItems.set(id, localItem);
        } else if (isJustUploaded) {
          // Newly uploaded document (regardless of creation age): always push metadata.
          itemsToUpsert.push(localItem);
          finalMergedItems.set(id, localItem);
        } else {
          if (syncMode === "incremental") {
            const needsUpload =
              Boolean(dirtyIdsSet?.has(String(id))) ||
              isLocalRecordDirtyAgainstLedger(key, localItem, syncedVersions);
            if (needsUpload) {
              itemsToUpsert.push(localItem);
            }
          } else {
            itemsToUpsert.push(localItem);
          }
          finalMergedItems.set(id, localItem);
        }
      }
    }
  }

  for (const remoteItem of dedupedRemoteItems) {
    const id = getItemId(remoteItem);
    if (!localMap.has(id)) {
      let isDeleted = false;
      if (deletedIdsSet?.has(id)) isDeleted = true;
      if (remoteDeletionIdsSet.has(id)) isDeleted = true;
      if (key === "case_documents" && excludedDocIdsSet?.has(id)) {
        isDeleted = true;
      }
      if (!isDeleted) {
        const merged = { ...remoteItem };
        if (key === "case_documents") {
          merged.local_state = remoteItem.storage_path
            ? "pending_download"
            : "synced";
        }
        finalMergedItems.set(id, merged);
      }
    }
  }

  return {
    itemsToUpsert,
    mergedItems: Array.from(finalMergedItems.values()),
  };
};

const mergeRecordArraysByTimestamp = <T extends { id?: any; updated_at?: any }>(
  mergedItems: T[],
  latestLocalItems: T[],
  deletedIds?: Set<string>,
  getId: (item: any) => string = (item) => String(item?.id ?? item?.name ?? ""),
): T[] => {
  const byId = new Map<string, T>();
  for (const item of mergedItems || []) {
    const id = getId(item);
    if (deletedIds?.has(id)) continue;
    byId.set(id, item);
  }
  for (const localItem of latestLocalItems || []) {
    const id = getId(localItem);
    if (deletedIds?.has(id)) continue;
    const existing = byId.get(id);
    if (!existing) {
      byId.set(id, localItem);
      continue;
    }
    const localTs = safe_revive_date(localItem.updated_at || 0).getTime();
    const existingTs = safe_revive_date(existing.updated_at || 0).getTime();
    if (localTs >= existingTs) {
      byId.set(id, localItem);
    }
  }
  return Array.from(byId.values());
};

const reconcileSessionsList = (
  mergedSessions: Session[],
  latestLocalSessions: Session[],
  deletedSessionIds: Set<string>,
): Session[] => {
  const byId = new Map<string, Session>();
  for (const s of mergedSessions || []) {
    if (deletedSessionIds.has(s.id)) continue;
    byId.set(s.id, s);
  }
  for (const localS of latestLocalSessions || []) {
    if (deletedSessionIds.has(localS.id)) continue;
    const existing = byId.get(localS.id);
    if (!existing) {
      byId.set(localS.id, localS);
      continue;
    }
    const localTs = safe_revive_date(localS.updated_at || 0).getTime();
    const existingTs = safe_revive_date(existing.updated_at || 0).getTime();
    if (
      localTs > existingTs ||
      (localTs === existingTs &&
        Boolean(localS.is_postponed) &&
        !Boolean(existing.is_postponed))
    ) {
      byId.set(localS.id, localS);
    }
  }
  return Array.from(byId.values());
};

/**
 * Reconciles a merged AppData snapshot produced by an async sync against
 * mutations made locally while that sync was in flight so newer local edits
 * (e.g. postponing another session mid-sync) are never overwritten.
 */
export const reconcileMidSyncAppData = (
  syncedMergedData: AppData,
  latestLocalData: AppData,
  deletedIds: DeletedIds,
): AppData => {
  const deletedClients = new Set(deletedIds.clients || []);
  const deletedCases = new Set(deletedIds.cases || []);
  const deletedStages = new Set(deletedIds.stages || []);
  const deletedSessions = new Set(deletedIds.sessions || []);

  const latestClientsMap = new Map(
    (latestLocalData.clients || []).map((c) => [c.id, c]),
  );
  const mergedClientsMap = new Map(
    (syncedMergedData.clients || []).map((c) => [c.id, c]),
  );
  const allClientIds = Array.from(
    new Set([...mergedClientsMap.keys(), ...latestClientsMap.keys()]),
  ).filter((id) => !deletedClients.has(id));

  const reconciledClients: Client[] = allClientIds.map((clientId) => {
    const mergedClient = mergedClientsMap.get(clientId);
    const localClient = latestClientsMap.get(clientId);
    if (!mergedClient) return localClient!;
    if (!localClient) return mergedClient;

    const mergedClientTs = safe_revive_date(mergedClient.updated_at || 0).getTime();
    const localClientTs = safe_revive_date(localClient.updated_at || 0).getTime();
    const baseClient = localClientTs >= mergedClientTs ? localClient : mergedClient;

    const mergedCasesMap = new Map(
      (mergedClient.cases || []).map((cs) => [cs.id, cs]),
    );
    const localCasesMap = new Map(
      (localClient.cases || []).map((cs) => [cs.id, cs]),
    );
    const allCaseIds = Array.from(
      new Set([...mergedCasesMap.keys(), ...localCasesMap.keys()]),
    ).filter((id) => !deletedCases.has(id));

    const reconciledCases: Case[] = allCaseIds.map((caseId) => {
      const mergedCase = mergedCasesMap.get(caseId);
      const localCase = localCasesMap.get(caseId);
      if (!mergedCase) return localCase!;
      if (!localCase) return mergedCase;

      const mergedCaseTs = safe_revive_date(mergedCase.updated_at || 0).getTime();
      const localCaseTs = safe_revive_date(localCase.updated_at || 0).getTime();
      const baseCase = localCaseTs >= mergedCaseTs ? localCase : mergedCase;

      const mergedStagesMap = new Map(
        (mergedCase.stages || []).map((st) => [st.id, st]),
      );
      const localStagesMap = new Map(
        (localCase.stages || []).map((st) => [st.id, st]),
      );
      const allStageIds = Array.from(
        new Set([...mergedStagesMap.keys(), ...localStagesMap.keys()]),
      ).filter((id) => !deletedStages.has(id));

      const reconciledStages: Stage[] = allStageIds.map((stageId) => {
        const mergedStage = mergedStagesMap.get(stageId);
        const localStage = localStagesMap.get(stageId);
        if (!mergedStage) return localStage!;
        if (!localStage) return mergedStage;

        const mergedStageTs = safe_revive_date(mergedStage.updated_at || 0).getTime();
        const localStageTs = safe_revive_date(localStage.updated_at || 0).getTime();
        const baseStage = localStageTs >= mergedStageTs ? localStage : mergedStage;

        return {
          ...baseStage,
          sessions: reconcileSessionsList(
            mergedStage.sessions || [],
            localStage.sessions || [],
            deletedSessions,
          ),
        };
      });

      return {
        ...baseCase,
        stages: reconciledStages,
      };
    });

    return {
      ...baseClient,
      cases: reconciledCases,
    };
  });

  const reconciledStandalone = reconcileSessionsList(
    syncedMergedData.standalone_sessions || [],
    latestLocalData.standalone_sessions || [],
    deletedSessions,
  );

  return {
    ...syncedMergedData,
    clients: reconciledClients,
    standalone_sessions:
      reconciledStandalone.length > 0 ? reconciledStandalone : undefined,
    admin_tasks: mergeRecordArraysByTimestamp(
      syncedMergedData.admin_tasks || [],
      latestLocalData.admin_tasks || [],
      new Set(deletedIds.admin_tasks || []),
    ),
    appointments: mergeRecordArraysByTimestamp(
      syncedMergedData.appointments || [],
      latestLocalData.appointments || [],
      new Set(deletedIds.appointments || []),
    ),
    accounting_entries: mergeRecordArraysByTimestamp(
      syncedMergedData.accounting_entries || [],
      latestLocalData.accounting_entries || [],
      new Set(deletedIds.accounting_entries || []),
    ),
    invoices: mergeRecordArraysByTimestamp(
      syncedMergedData.invoices || [],
      latestLocalData.invoices || [],
      new Set(deletedIds.invoices || []),
    ),
    documents: mergeRecordArraysByTimestamp(
      syncedMergedData.documents || [],
      latestLocalData.documents || [],
      new Set(deletedIds.documents || []),
    ),
  };
};
