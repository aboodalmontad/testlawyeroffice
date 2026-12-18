import {
  AppData,
  Case,
  Client,
  Permissions,
  Profile,
  Session,
  Stage,
  StageRolloverRecord,
} from "../types";
import { to_input_date_string } from "./dateUtils";
import { generateId } from "./idUtils";
import { getMonotonicUpdatedAtIso } from "./syncSessionUtils";
import { isAssistantProfile, normalizePermissions } from "./visibilityControl";

export const extractYearFromDate = (
  dateStr?: Date | string | null,
): number | null => {
  if (!dateStr) return null;
  if (dateStr instanceof Date) {
    const y = dateStr.getFullYear();
    return Number.isInteger(y) && y >= 1900 && y <= 2200 ? y : null;
  }
  const str = String(dateStr).trim();
  if (!str) return null;

  const isoPrefix = str.match(/^(\d{4})[-/]/);
  if (isoPrefix) {
    const y = parseInt(isoPrefix[1], 10);
    if (y >= 1900 && y <= 2200) return y;
  }

  const normalized = to_input_date_string(str);
  if (normalized) {
    const m = normalized.match(/^(\d{4})-/);
    if (m) {
      const y = parseInt(m[1], 10);
      if (y >= 1900 && y <= 2200) return y;
    }
  }
  return null;
};

export interface StageBaseYearInference {
  year: number | null;
  source:
    | "explicit"
    | "rollover_log"
    | "sessions"
    | "first_session"
    | "ambiguous"
    | "unknown";
  isAmbiguous: boolean;
  candidateYears: number[];
}

export const inferStageBaseYear = (
  stage: Stage,
  rollovers: StageRolloverRecord[] = [],
  referenceTargetYear?: number,
): StageBaseYearInference => {
  if (
    typeof stage.base_year === "number" &&
    Number.isInteger(stage.base_year) &&
    stage.base_year >= 1900 &&
    stage.base_year <= 2200
  ) {
    return {
      year: stage.base_year,
      source: "explicit",
      isAmbiguous: false,
      candidateYears: [stage.base_year],
    };
  }

  const stageRollovers = (rollovers || [])
    .filter((r) => r.stage_id === stage.id)
    .sort((a, b) => b.new_year - a.new_year);
  if (stageRollovers.length > 0) {
    const latestYear = stageRollovers[0].new_year;
    return {
      year: latestYear,
      source: "rollover_log",
      isAmbiguous: false,
      candidateYears: [latestYear],
    };
  }

  const sessions = stage.sessions || [];
  const explicitCaseYears = new Set<number>();
  const nonTargetSessionYears = new Set<number>();
  const allSessionYears = new Set<number>();

  for (const s of sessions) {
    if (
      typeof s.case_year === "number" &&
      Number.isInteger(s.case_year) &&
      s.case_year >= 1900 &&
      s.case_year <= 2200
    ) {
      explicitCaseYears.add(s.case_year);
    }
    const sy = extractYearFromDate(s.date);
    if (sy !== null) {
      allSessionYears.add(sy);
      if (!referenceTargetYear || sy < referenceTargetYear) {
        nonTargetSessionYears.add(sy);
      }
    }
  }

  if (explicitCaseYears.size === 1) {
    const y = Array.from(explicitCaseYears)[0];
    return {
      year: y,
      source: "sessions",
      isAmbiguous: false,
      candidateYears: [y],
    };
  }

  if (explicitCaseYears.size > 1) {
    return {
      year: null,
      source: "ambiguous",
      isAmbiguous: true,
      candidateYears: Array.from(explicitCaseYears).sort((a, b) => a - b),
    };
  }

  const firstYear = extractYearFromDate(stage.first_session_date);

  if (nonTargetSessionYears.size === 1) {
    const onlyPriorSessionYear = Array.from(nonTargetSessionYears)[0];
    if (firstYear !== null && firstYear !== onlyPriorSessionYear) {
      return {
        year: null,
        source: "ambiguous",
        isAmbiguous: true,
        candidateYears: Array.from(
          new Set([firstYear, onlyPriorSessionYear]),
        ).sort((a, b) => a - b),
      };
    }
    return {
      year: onlyPriorSessionYear,
      source: "sessions",
      isAmbiguous: false,
      candidateYears: [onlyPriorSessionYear],
    };
  }

  if (nonTargetSessionYears.size > 1) {
    return {
      year: null,
      source: "ambiguous",
      isAmbiguous: true,
      candidateYears: Array.from(nonTargetSessionYears).sort((a, b) => a - b),
    };
  }

  if (firstYear !== null) {
    return {
      year: firstYear,
      source: "first_session",
      isAmbiguous: false,
      candidateYears: [firstYear],
    };
  }

  if (allSessionYears.size > 0) {
    return {
      year: null,
      source: "ambiguous",
      isAmbiguous: true,
      candidateYears: Array.from(allSessionYears).sort((a, b) => a - b),
    };
  }

  return {
    year: null,
    source: "unknown",
    isAmbiguous: true,
    candidateYears: [],
  };
};

export const findRolloverRecordForStageYear = (
  stageId: string,
  targetYear: number,
  rollovers: StageRolloverRecord[] = [],
): StageRolloverRecord | undefined =>
  (rollovers || []).find(
    (r) => r.stage_id === stageId && Number(r.new_year) === Number(targetYear),
  );

export const isStageRolledOverForYear = (
  stage: Stage,
  targetYear: number,
  rollovers: StageRolloverRecord[] = [],
): boolean => {
  if (findRolloverRecordForStageYear(stage.id, targetYear, rollovers)) {
    return true;
  }
  return (
    typeof stage.base_year === "number" &&
    Number(stage.base_year) === Number(targetYear) &&
    (rollovers || []).some((r) => r.stage_id === stage.id && r.new_year >= targetYear)
  );
};

export const canUserRolloverCases = (
  permissions?: Partial<Permissions> | null,
  profile?: Partial<Profile> | null,
): boolean => {
  if (profile && !isAssistantProfile(profile)) {
    return true;
  }
  const normalized = normalizePermissions(permissions, profile);
  return Boolean(normalized.can_rollover_cases);
};

export interface ResolveSessionMetadataResult {
  case_number: string;
  case_year?: number | null;
}

/**
 * Resolves the authoritative case_number and case_year for a session on a given date:
 * - If the stage has already rolled over to `sessionYear`, uses the rolled-over case_number & `sessionYear`.
 * - If `sessionYear` falls in a historical year that appears as `old_year` in a rollover log, uses `old_case_number` & `old_year`.
 * - If `sessionYear` is in an un-rolled-over future year (e.g. 2028 after rolling over to 2027),
 *   uses the active stage base (e.g. 1200 / base_year=2027) WITHOUT rolling the stage over to 2028.
 */
export const resolveSessionMetadataForStageDate = ({
  stage,
  sessionDate,
  rollovers = [],
  fallbackCaseNumber,
  fallbackCaseYear,
}: {
  stage?: Stage | null;
  sessionDate?: Date | string | null;
  rollovers?: StageRolloverRecord[];
  fallbackCaseNumber?: string;
  fallbackCaseYear?: number | null;
}): ResolveSessionMetadataResult => {
  const sessionYear = extractYearFromDate(sessionDate);
  if (!stage) {
    return {
      case_number: fallbackCaseNumber || "",
      case_year: fallbackCaseYear ?? sessionYear ?? null,
    };
  }

  const stageRollovers = (rollovers || [])
    .filter((r) => r.stage_id === stage.id)
    .sort((a, b) => a.new_year - b.new_year);

  if (sessionYear !== null) {
    const exactNewRollover = stageRollovers.find(
      (r) => Number(r.new_year) === sessionYear,
    );
    if (exactNewRollover) {
      return {
        case_number: exactNewRollover.new_case_number,
        case_year: sessionYear,
      };
    }

    if (
      typeof stage.base_year === "number" &&
      stage.base_year === sessionYear
    ) {
      return {
        case_number: stage.case_number || fallbackCaseNumber || "",
        case_year: sessionYear,
      };
    }

    const matchingOldRollover = stageRollovers.find(
      (r) => Number(r.old_year) === sessionYear,
    );
    if (matchingOldRollover) {
      return {
        case_number: matchingOldRollover.old_case_number,
        case_year: sessionYear,
      };
    }

    // If stage has a rollover for a year < sessionYear (e.g. rolled over to 2027, session postponed to 2028),
    // keep the most recent active rolled-over number/year (2027) without promoting base_year to 2028.
    const latestPriorRollover = [...stageRollovers]
      .filter((r) => r.new_year < sessionYear)
      .sort((a, b) => b.new_year - a.new_year)[0];
    if (latestPriorRollover) {
      return {
        case_number: latestPriorRollover.new_case_number,
        case_year: stage.base_year ?? latestPriorRollover.new_year,
      };
    }

    if (typeof stage.base_year === "number") {
      return {
        case_number: stage.case_number || fallbackCaseNumber || "",
        case_year: stage.base_year,
      };
    }

    return {
      case_number: stage.case_number || fallbackCaseNumber || "",
      case_year: fallbackCaseYear ?? sessionYear,
    };
  }

  return {
    case_number: stage.case_number || fallbackCaseNumber || "",
    case_year: stage.base_year ?? fallbackCaseYear ?? null,
  };
};

export interface RolloverPreviewItem {
  clientId: string;
  clientName: string;
  caseId: string;
  caseSubject: string;
  opponentName: string;
  caseStatus: Case["status"];
  stageId: string;
  court: string;
  oldCaseNumber: string;
  inferredOldYear: number | null;
  oldYearSource: StageBaseYearInference["source"];
  isOldYearAmbiguous: boolean;
  candidateYears: number[];
  targetYear: number;
  targetYearSessions: Session[];
  targetYearSessionCount: number;
  priorSessionsCount: number;
  totalSessionsCount: number;
  alreadyRolledOver: boolean;
  existingRollover?: StageRolloverRecord;
  isDecided: boolean;
}

export const buildRolloverPreviewItems = ({
  clients,
  rollovers = [],
  targetYear,
  clientIdFilter,
  caseIdFilter,
  stageIdFilter,
}: {
  clients: Client[];
  rollovers?: StageRolloverRecord[];
  targetYear: number;
  clientIdFilter?: string;
  caseIdFilter?: string;
  stageIdFilter?: string;
}): RolloverPreviewItem[] => {
  const items: RolloverPreviewItem[] = [];

  for (const client of clients || []) {
    if (clientIdFilter && client.id !== clientIdFilter) continue;
    for (const caseItem of client.cases || []) {
      if (caseIdFilter && caseItem.id !== caseIdFilter) continue;
      for (const stage of caseItem.stages || []) {
        if (stageIdFilter && stage.id !== stageIdFilter) continue;

        const existingRollover = findRolloverRecordForStageYear(
          stage.id,
          targetYear,
          rollovers,
        );
        const alreadyRolledOver = isStageRolledOverForYear(
          stage,
          targetYear,
          rollovers,
        );
        const inference = inferStageBaseYear(stage, rollovers, targetYear);

        const sessions = stage.sessions || [];
        const targetYearSessions = sessions.filter(
          (s) => extractYearFromDate(s.date) === targetYear,
        );
        const priorSessionsCount = sessions.filter((s) => {
          const y = extractYearFromDate(s.date);
          return y !== null && y < targetYear;
        }).length;

        items.push({
          clientId: client.id,
          clientName: client.name,
          caseId: caseItem.id,
          caseSubject: caseItem.subject,
          opponentName: caseItem.opponent_name,
          caseStatus: caseItem.status,
          stageId: stage.id,
          court: stage.court,
          oldCaseNumber: stage.case_number || "",
          inferredOldYear: existingRollover
            ? existingRollover.old_year
            : inference.year,
          oldYearSource: inference.source,
          isOldYearAmbiguous: existingRollover ? false : inference.isAmbiguous,
          candidateYears: inference.candidateYears,
          targetYear,
          targetYearSessions,
          targetYearSessionCount: targetYearSessions.length,
          priorSessionsCount,
          totalSessionsCount: sessions.length,
          alreadyRolledOver,
          existingRollover,
          isDecided: Boolean(stage.decision_date),
        });
      }
    }
  }

  return items;
};

export interface RolloverStageRequestItem {
  stageId: string;
  newCaseNumber: string;
  oldYear?: number | null;
  notes?: string | null;
}

export interface ExecuteRolloverParams {
  data: AppData;
  items: RolloverStageRequestItem[];
  targetYear: number;
  permissions?: Partial<Permissions> | null;
  profile?: Partial<Profile> | null;
  effectiveUserId?: string | null;
  userId?: string | null;
  inFlightLocks?: Set<string>;
}

export interface ExecuteRolloverSummaryItem {
  clientId: string;
  clientName: string;
  caseId: string;
  caseSubject: string;
  stageId: string;
  court: string;
  oldCaseNumber: string;
  newCaseNumber: string;
  oldYear: number;
  newYear: number;
  affectedSessionCount: number;
  preservedPriorSessionCount: number;
}

export interface ExecuteRolloverResult {
  success: boolean;
  error: string | null;
  nextData: AppData;
  appliedRollovers: StageRolloverRecord[];
  dirtyStageIds: string[];
  dirtySessionIds: string[];
  dirtyRolloverIds: string[];
  summaryItems: ExecuteRolloverSummaryItem[];
}

export const executeCaseRolloverInAppData = ({
  data,
  items,
  targetYear,
  permissions,
  profile,
  effectiveUserId,
  userId,
  inFlightLocks,
}: ExecuteRolloverParams): ExecuteRolloverResult => {
  const fail = (error: string): ExecuteRolloverResult => ({
    success: false,
    error,
    nextData: data,
    appliedRollovers: [],
    dirtyStageIds: [],
    dirtySessionIds: [],
    dirtyRolloverIds: [],
    summaryItems: [],
  });

  if (!canUserRolloverCases(permissions, profile)) {
    return fail("ليس لديك صلاحية تنفيذ تدوير الدعاوى.");
  }

  if (
    !Number.isInteger(targetYear) ||
    targetYear < 1900 ||
    targetYear > 2200
  ) {
    return fail("السنة المستهدفة للتدوير غير صالحة.");
  }

  if (!Array.isArray(items) || items.length === 0) {
    return fail("يرجى اختيار مرحلة قضائية واحدة على الأقل للتدوير.");
  }

  // Reject duplicate stage IDs inside the same request batch
  const seenStageIds = new Set<string>();
  for (const item of items) {
    if (!item?.stageId) {
      return fail("معرّف المرحلة غير صالح.");
    }
    if (seenStageIds.has(item.stageId)) {
      return fail("لا يمكن تدوير نفس المرحلة أكثر من مرة في العملية الواحدة.");
    }
    seenStageIds.add(item.stageId);
  }

  const existingRollovers = data.stage_rollovers || [];
  const acquiredLocks: string[] = [];

  if (inFlightLocks) {
    for (const item of items) {
      const lockKey = `${item.stageId}::${targetYear}`;
      if (inFlightLocks.has(lockKey)) {
        return fail("يوجد تدوير قيد التنفيذ بالفعل لهذه المرحلة في هذه السنة.");
      }
      acquiredLocks.push(lockKey);
    }
    acquiredLocks.forEach((k) => inFlightLocks.add(k));
  }

  try {
    interface ValidatedTarget {
      client: Client;
      caseItem: Case;
      stage: Stage;
      oldYear: number;
      newCaseNumber: string;
      oldCaseNumber: string;
      notes?: string | null;
      affectedSessions: Session[];
      preservedPriorSessionCount: number;
    }

    const validatedByStageId = new Map<string, ValidatedTarget>();
    const stageLookup = new Map<
      string,
      { client: Client; caseItem: Case; stage: Stage }
    >();

    for (const client of data.clients || []) {
      for (const caseItem of client.cases || []) {
        for (const stage of caseItem.stages || []) {
          stageLookup.set(stage.id, { client, caseItem, stage });
        }
      }
    }

    for (const reqItem of items) {
      const found = stageLookup.get(reqItem.stageId);
      if (!found) {
        return fail("تعذر العثور على إحدى المراحل المحددة.");
      }

      const { client, caseItem, stage } = found;
      const newCaseNumber = String(reqItem.newCaseNumber || "").trim();
      if (!newCaseNumber) {
        return fail(
          `يرجى إدخال رقم الأساس الجديد للمرحلة (${stage.court} - ${caseItem.subject}).`,
        );
      }

      // Duplicate rollover protection (stage_id + new_year)
      const dupLog = findRolloverRecordForStageYear(
        stage.id,
        targetYear,
        existingRollovers,
      );
      if (dupLog) {
        return fail(
          `تم تدوير هذه المرحلة (${stage.court}) مسبقاً إلى عام ${targetYear} برقم أساس ${dupLog.new_case_number}.`,
        );
      }

      if (
        typeof stage.base_year === "number" &&
        stage.base_year >= targetYear
      ) {
        return fail(
          `المرحلة (${stage.court}) تحمل بالفعل سنة أساس ${stage.base_year} ولا يمكن تدويرها إلى ${targetYear}.`,
        );
      }

      const inferred = inferStageBaseYear(stage, existingRollovers, targetYear);
      const explicitOldYear =
        typeof reqItem.oldYear === "number" &&
        Number.isInteger(reqItem.oldYear)
          ? reqItem.oldYear
          : null;

      let resolvedOldYear: number | null = explicitOldYear;
      if (resolvedOldYear === null) {
        if (inferred.isAmbiguous || inferred.year === null) {
          return fail(
            `سنة الأساس القديمة غير محددة أو متعارضة للمرحلة (${stage.court} - ${caseItem.subject}). يرجى تحديد السنة القديمة يدوياً قبل التنفيذ.`,
          );
        }
        resolvedOldYear = inferred.year;
      }

      if (resolvedOldYear >= targetYear) {
        return fail(
          `يجب أن تكون السنة الجديدة (${targetYear}) أكبر من سنة الأساس القديمة (${resolvedOldYear}) للمرحلة (${stage.court}).`,
        );
      }

      const stageSessions = stage.sessions || [];
      const affectedSessions = stageSessions.filter(
        (s) => extractYearFromDate(s.date) === targetYear,
      );
      const preservedPriorSessionCount = stageSessions.filter((s) => {
        const y = extractYearFromDate(s.date);
        return y !== null && y < targetYear;
      }).length;

      validatedByStageId.set(stage.id, {
        client,
        caseItem,
        stage,
        oldYear: resolvedOldYear,
        newCaseNumber,
        oldCaseNumber: stage.case_number || "",
        notes: reqItem.notes ?? null,
        affectedSessions,
        preservedPriorSessionCount,
      });
    }

    const dirtyStageIds: string[] = [];
    const dirtySessionIds: string[] = [];
    const dirtyRolloverIds: string[] = [];
    const appliedRollovers: StageRolloverRecord[] = [];
    const summaryItems: ExecuteRolloverSummaryItem[] = [];

    const rolledOverAt = new Date().toISOString();
    const ownerUserId = effectiveUserId || userId || undefined;
    const performedBy = userId || profile?.id || ownerUserId || null;
    const performedByName = profile?.full_name || null;

    const nextClients: Client[] = (data.clients || []).map((client) => {
      let clientChanged = false;
      const nextCases = (client.cases || []).map((caseItem) => {
        let caseChanged = false;
        const nextStages = (caseItem.stages || []).map((stage) => {
          const plan = validatedByStageId.get(stage.id);
          if (!plan) return stage;

          clientChanged = true;
          caseChanged = true;

          const stageMonotonicTs = getMonotonicUpdatedAtIso(
            stage.updated_at,
            ...stage.sessions.map((s) => s.updated_at),
          );

          const affectedIds: string[] = [];
          const nextSessions = (stage.sessions || []).map((s) => {
            const sYear = extractYearFromDate(s.date);
            if (sYear !== targetYear) {
              return s;
            }
            affectedIds.push(s.id);
            dirtySessionIds.push(s.id);
            return {
              ...s,
              case_number: plan.newCaseNumber,
              case_year: targetYear,
              updated_at: getMonotonicUpdatedAtIso(
                s.updated_at,
                stageMonotonicTs,
              ),
            };
          });

          dirtyStageIds.push(stage.id);

          const rolloverRecord: StageRolloverRecord = {
            id: generateId("rollover"),
            user_id: stage.user_id || client.user_id || ownerUserId,
            client_id: client.id,
            case_id: caseItem.id,
            stage_id: stage.id,
            old_case_number: plan.oldCaseNumber,
            new_case_number: plan.newCaseNumber,
            old_year: plan.oldYear,
            new_year: targetYear,
            rolled_over_at: rolledOverAt,
            performed_by: performedBy,
            performed_by_name: performedByName,
            affected_session_ids: affectedIds,
            affected_session_count: affectedIds.length,
            notes: plan.notes ?? null,
            updated_at: stageMonotonicTs,
          };

          appliedRollovers.push(rolloverRecord);
          dirtyRolloverIds.push(rolloverRecord.id);

          summaryItems.push({
            clientId: client.id,
            clientName: client.name,
            caseId: caseItem.id,
            caseSubject: caseItem.subject,
            stageId: stage.id,
            court: stage.court,
            oldCaseNumber: plan.oldCaseNumber,
            newCaseNumber: plan.newCaseNumber,
            oldYear: plan.oldYear,
            newYear: targetYear,
            affectedSessionCount: affectedIds.length,
            preservedPriorSessionCount: plan.preservedPriorSessionCount,
          });

          return {
            ...stage,
            case_number: plan.newCaseNumber,
            base_year: targetYear,
            sessions: nextSessions,
            updated_at: stageMonotonicTs,
          };
        });

        return caseChanged ? { ...caseItem, stages: nextStages } : caseItem;
      });

      return clientChanged ? { ...client, cases: nextCases } : client;
    });

    // Update standalone_sessions if present (restricted assistant views)
    const nextStandaloneSessions = Array.isArray(data.standalone_sessions)
      ? data.standalone_sessions.map((s) => {
          if (!s.stage_id) return s;
          const plan = validatedByStageId.get(s.stage_id);
          if (!plan) return s;
          if (extractYearFromDate(s.date) !== targetYear) return s;
          return {
            ...s,
            case_number: plan.newCaseNumber,
            case_year: targetYear,
            updated_at: getMonotonicUpdatedAtIso(s.updated_at, rolledOverAt),
          };
        })
      : undefined;

    const nextRollovers = deduplicateStageRolloversByStageAndYear([
      ...existingRollovers,
      ...appliedRollovers,
    ]);

    return {
      success: true,
      error: null,
      nextData: {
        ...data,
        clients: nextClients,
        stage_rollovers: nextRollovers,
        ...(nextStandaloneSessions !== undefined
          ? { standalone_sessions: nextStandaloneSessions }
          : {}),
      },
      appliedRollovers,
      dirtyStageIds,
      dirtySessionIds,
      dirtyRolloverIds,
      summaryItems,
    };
  } finally {
    if (inFlightLocks) {
      acquiredLocks.forEach((k) => inFlightLocks.delete(k));
    }
  }
};

/**
 * Ensures strictly at most 1 rollover record exists per (stage_id, new_year).
 * Prefers server-authoritative / earliest recorded rollover when resolving offline duplicates.
 */
export const deduplicateStageRolloversByStageAndYear = (
  records: StageRolloverRecord[] = [],
  preferredIds?: Set<string>,
): StageRolloverRecord[] => {
  const byKey = new Map<string, StageRolloverRecord>();

  for (const raw of records || []) {
    if (!raw || !raw.stage_id || raw.new_year === undefined || raw.new_year === null) {
      continue;
    }
    const key = `${raw.stage_id}::${Number(raw.new_year)}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, raw);
      continue;
    }

    const rawPreferred = Boolean(preferredIds?.has(raw.id));
    const existingPreferred = Boolean(preferredIds?.has(existing.id));
    if (rawPreferred && !existingPreferred) {
      byKey.set(key, raw);
      continue;
    }
    if (!rawPreferred && existingPreferred) {
      continue;
    }

    const rawTime = Date.parse(raw.rolled_over_at || raw.updated_at || "") || 0;
    const existingTime =
      Date.parse(existing.rolled_over_at || existing.updated_at || "") || 0;
    if (rawTime > 0 && (existingTime === 0 || rawTime < existingTime)) {
      byKey.set(key, raw);
    }
  }

  return Array.from(byKey.values()).sort((a, b) => {
    const tA = Date.parse(a.rolled_over_at || a.updated_at || "") || 0;
    const tB = Date.parse(b.rolled_over_at || b.updated_at || "") || 0;
    return tB - tA;
  });
};
