import {
  AdminTask,
  AppData,
  Case,
  CaseTask,
  Client,
  EMPTY_ASSISTANT_PERMISSIONS,
  Permissions,
  Profile,
  Session,
} from "../types";

export type TasksAndSessionsViewMode = "all" | "assigned";

export interface TaskAndSessionVisibilityState {
  isAssistant: boolean;
  isManagerRestricted: boolean;
  canViewTasks: boolean;
  canViewSessions: boolean;
  canViewClients: boolean;
  canViewCases: boolean;
  hasBroadOfficeView: boolean;
  canChooseViewAll: boolean;
  canToggleAssignedFilter: boolean;
  effectiveViewMode: TasksAndSessionsViewMode;
  requestedViewMode: TasksAndSessionsViewMode;
}

export interface VisibilityFlatData {
  clients?: any[];
  cases?: any[];
  stages?: any[];
  sessions?: any[];
  admin_tasks?: any[];
  appointments?: any[];
  accounting_entries?: any[];
  assistants?: any[];
  invoices?: any[];
  invoice_items?: any[];
  case_documents?: any[];
  profiles?: any[];
  site_finances?: any[];
  sync_deletions?: any[];
  audit_logs?: any[];
  voice_tasks?: any[];
  voice_task_recipients?: any[];
  stage_rollovers?: any[];
}

export const FULL_OWNER_PERMISSIONS: Permissions = {
  can_view_agenda: true,
  can_view_clients: true,
  can_add_client: true,
  can_edit_client: true,
  can_delete_client: true,
  can_view_cases: true,
  can_add_case: true,
  can_edit_case: true,
  can_delete_case: true,
  can_rollover_cases: true,
  can_view_sessions: true,
  can_add_session: true,
  can_edit_session: true,
  can_delete_session: true,
  can_postpone_session: true,
  can_decide_session: true,
  can_view_documents: true,
  can_download_documents: true,
  can_add_document: true,
  can_delete_document: true,
  can_sync_archive: true,
  can_view_finance: true,
  can_add_financial_entry: true,
  can_delete_financial_entry: true,
  can_manage_invoices: true,
  can_view_admin_tasks: true,
  can_add_admin_task: true,
  can_edit_admin_task: true,
  can_delete_admin_task: true,
  can_view_reports: true,
  only_assigned_tasks_and_sessions: false,
  office_approved: true,
};

export const normalizeIdentityString = (value?: string | null): string => {
  if (!value) return "";
  return String(value).replace(/\s+/g, " ").trim().toLowerCase();
};

export const isAssistantProfile = (
  profile?: Partial<Profile> | null,
): boolean => {
  if (!profile) return false;
  if (profile.role === "admin") return false;
  return Boolean(profile.lawyer_id);
};

export const hasConfiguredPermissions = (
  rawPermissions?: Partial<Permissions> | { permissions?: Partial<Permissions> } | null,
): boolean => {
  if (!rawPermissions || typeof rawPermissions !== "object") return false;
  const rawObj = (rawPermissions as any).permissions || rawPermissions;
  if (!rawObj || typeof rawObj !== "object") return false;
  return Object.keys(rawObj).some((k) => k.startsWith("can_"));
};

export const normalizePermissions = (
  rawPermissions?: Partial<Permissions> | { permissions?: Partial<Permissions> } | null,
  profile?: Partial<Profile> | null,
): Permissions => {
  if (profile && !isAssistantProfile(profile)) {
    return {
      ...FULL_OWNER_PERMISSIONS,
      only_assigned_tasks_and_sessions: false,
      office_approved: true,
    };
  }

  const rawObj =
    rawPermissions && typeof rawPermissions === "object"
      ? (rawPermissions as any).permissions || rawPermissions
      : profile?.permissions && typeof profile.permissions === "object"
        ? (profile.permissions as any).permissions || profile.permissions
        : null;

  if (!rawObj || typeof rawObj !== "object" || !hasConfiguredPermissions(rawObj)) {
    return {
      ...EMPTY_ASSISTANT_PERMISSIONS,
      only_assigned_tasks_and_sessions: Boolean(
        (rawObj as any)?.only_assigned_tasks_and_sessions,
      ),
      office_approved: false,
    };
  }

  const hasGrantedCanPerm = Object.entries(rawObj).some(
    ([key, val]) => key.startsWith("can_") && Boolean(val),
  );

  return {
    ...EMPTY_ASSISTANT_PERMISSIONS,
    ...rawObj,
    only_assigned_tasks_and_sessions: Boolean(
      rawObj?.only_assigned_tasks_and_sessions,
    ),
    office_approved:
      rawObj.office_approved === false
        ? false
        : rawObj.office_approved === true || hasGrantedCanPerm,
  };
};

export const hasAnyGrantedAssistantPermission = (
  permissions?: Partial<Permissions> | { permissions?: Partial<Permissions> } | null,
): boolean => {
  const normalized = normalizePermissions(permissions);
  return Object.entries(normalized).some(
    ([key, val]) => key.startsWith("can_") && Boolean(val),
  );
};

export const isAssistantAcceptedByLawyer = (
  profile?: Partial<Profile> | null,
  permissions?: Partial<Permissions> | { permissions?: Partial<Permissions> } | null,
): boolean => {
  if (!profile) return false;
  if (profile.role === "admin") return true;
  if (!isAssistantProfile(profile)) return true;

  const sourcePerms = permissions ?? profile.permissions;
  const rawObj =
    sourcePerms && typeof sourcePerms === "object"
      ? (sourcePerms as any).permissions || sourcePerms
      : null;

  if (!rawObj || typeof rawObj !== "object") return false;
  if (rawObj.office_approved === false) return false;
  return hasAnyGrantedAssistantPermission(rawObj);
};

export const canAssistantAccessOffice = (
  profile?: Partial<Profile> | null,
  permissions?: Partial<Permissions> | { permissions?: Partial<Permissions> } | null,
): boolean => {
  if (!profile) return false;
  if (profile.role === "admin") return true;
  if (!isAssistantProfile(profile)) {
    return Boolean(profile.is_approved) && profile.is_active !== false;
  }
  if (!profile.is_approved || profile.is_active === false) {
    return false;
  }
  return isAssistantAcceptedByLawyer(profile, permissions);
};

export const mergeRegisteredAssistantsIntoDropdown = (
  existingAssistants: (string | { name: string; user_id?: string })[] | undefined,
  profiles: Partial<Profile>[] | undefined,
  officeOwnerId?: string | null,
  deletedAssistantNames?: Set<string> | string[] | null,
): (string | { name: string; user_id?: string })[] => {
  const deletedSet = new Set<string>(
    Array.isArray(deletedAssistantNames)
      ? deletedAssistantNames.map((n) => normalizeIdentityString(n))
      : deletedAssistantNames
        ? Array.from(deletedAssistantNames).map((n) => normalizeIdentityString(n))
        : [],
  );

  const byNormName = new Map<string, string | { name: string; user_id?: string }>();
  byNormName.set(normalizeIdentityString("بدون تخصيص"), "بدون تخصيص");

  for (const raw of existingAssistants || []) {
    if (typeof raw === "string") {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const norm = normalizeIdentityString(trimmed);
      if (!byNormName.has(norm)) {
        byNormName.set(norm, trimmed);
      }
    } else if (raw && typeof raw === "object" && raw.name) {
      const trimmed = String(raw.name).trim();
      if (!trimmed) continue;
      if (officeOwnerId && raw.user_id && raw.user_id !== officeOwnerId) continue;
      const norm = normalizeIdentityString(trimmed);
      const existing = byNormName.get(norm);
      if (
        !existing ||
        typeof existing === "string" ||
        (!existing.user_id && raw.user_id)
      ) {
        byNormName.set(norm, {
          ...raw,
          name: trimmed,
          user_id: raw.user_id || officeOwnerId || undefined,
        });
      }
    }
  }

  if (officeOwnerId && Array.isArray(profiles)) {
    for (const p of profiles) {
      if (!p || p.lawyer_id !== officeOwnerId) continue;
      if (!canAssistantAccessOffice(p, p.permissions)) continue;
      const trimmed = String(p.full_name || "").trim();
      if (!trimmed || trimmed === "بدون تخصيص") continue;
      const norm = normalizeIdentityString(trimmed);
      if (deletedSet.has(norm)) continue;
      if (!byNormName.has(norm)) {
        byNormName.set(norm, { name: trimmed, user_id: officeOwnerId });
      }
    }
  }

  return Array.from(byNormName.values());
};

export const isRecordAssignedToAssistant = (
  record: { assignee?: string | null; assignee_id?: string | null } | null | undefined,
  assistantProfile?: Partial<Profile> | null,
): boolean => {
  if (!record || !assistantProfile) return false;

  const assigneeId = record.assignee_id ? String(record.assignee_id).trim() : "";
  if (assigneeId && assistantProfile.id && assigneeId === assistantProfile.id) {
    return true;
  }

  const normAssignee = normalizeIdentityString(record.assignee);
  if (
    !normAssignee ||
    normAssignee === "بدون تخصيص" ||
    normAssignee === "الجميع"
  ) {
    return false;
  }

  const normAssistantName = normalizeIdentityString(assistantProfile.full_name);
  if (normAssistantName && normAssignee === normAssistantName) {
    return true;
  }

  if (assistantProfile.id && normAssignee === normalizeIdentityString(assistantProfile.id)) {
    return true;
  }

  return false;
};

export const getTaskAndSessionVisibilityState = ({
  permissions,
  profile,
  requestedViewMode = "all",
}: {
  permissions?: Partial<Permissions> | null;
  profile?: Partial<Profile> | null;
  requestedViewMode?: TasksAndSessionsViewMode;
}): TaskAndSessionVisibilityState => {
  const isAssistant = isAssistantProfile(profile);
  const normalizedPerms = normalizePermissions(permissions, profile);

  const isManagerRestricted =
    isAssistant && Boolean(normalizedPerms.only_assigned_tasks_and_sessions);

  const canViewTasks = !isAssistant || Boolean(normalizedPerms.can_view_admin_tasks);
  const canViewSessions = !isAssistant || Boolean(normalizedPerms.can_view_sessions);
  const canViewClients = !isAssistant || Boolean(normalizedPerms.can_view_clients);
  const canViewCases =
    !isAssistant ||
    (Boolean(normalizedPerms.can_view_cases) && canViewClients);

  const hasBroadOfficeView =
    !isAssistant ||
    (canViewTasks && canViewSessions && canViewClients && canViewCases);

  const canChooseViewAll =
    !isManagerRestricted && (canViewTasks || canViewSessions);
  const canToggleAssignedFilter = canViewTasks || canViewSessions;

  const safeRequested: TasksAndSessionsViewMode =
    requestedViewMode === "assigned" ? "assigned" : "all";

  const effectiveViewMode: TasksAndSessionsViewMode = isManagerRestricted
    ? "assigned"
    : safeRequested;

  return {
    isAssistant,
    isManagerRestricted,
    canViewTasks,
    canViewSessions,
    canViewClients,
    canViewCases,
    hasBroadOfficeView,
    canChooseViewAll,
    canToggleAssignedFilter,
    effectiveViewMode,
    requestedViewMode: safeRequested,
  };
};

export const redactTaskForUser = <T extends Partial<AdminTask>>(
  task: T,
  permissions?: Partial<Permissions> | null,
  profile?: Partial<Profile> | null,
): T => {
  const isAssistant = isAssistantProfile(profile);
  if (!isAssistant) return task;

  const normalizedPerms = normalizePermissions(permissions, profile);
  const canSeeCaseLink =
    Boolean(normalizedPerms.can_view_cases) &&
    Boolean(normalizedPerms.can_view_clients);

  if (canSeeCaseLink) return task;

  const { case_id, ...rest } = task as any;
  return rest as T;
};

export const redactSessionForUser = <T extends Partial<Session>>(
  session: T,
  permissions?: Partial<Permissions> | null,
  profile?: Partial<Profile> | null,
): T => {
  const isAssistant = isAssistantProfile(profile);
  if (!isAssistant) return session;

  const normalizedPerms = normalizePermissions(permissions, profile);
  const canViewClients = Boolean(normalizedPerms.can_view_clients);
  const canViewCases = Boolean(normalizedPerms.can_view_cases) && canViewClients;

  if (canViewClients && canViewCases) return session;

  return {
    ...session,
    client_id: canViewClients ? session.client_id : undefined,
    client_name: canViewClients ? session.client_name : "موكل مقيد",
    case_id: canViewCases ? session.case_id : undefined,
    case_subject: canViewCases ? session.case_subject : undefined,
    opponent_name: canViewCases ? session.opponent_name : "",
  };
};

export const filterAdminTasksForUser = <T extends Partial<AdminTask>>(
  tasks: T[],
  permissions?: Partial<Permissions> | null,
  profile?: Partial<Profile> | null,
  requestedViewMode: TasksAndSessionsViewMode = "all",
  expectedOfficeOwnerId?: string | null,
): T[] => {
  if (!Array.isArray(tasks)) return [];
  const state = getTaskAndSessionVisibilityState({
    permissions,
    profile,
    requestedViewMode,
  });

  if (!state.canViewTasks) return [];

  return tasks
    .filter((task) => {
      if (
        expectedOfficeOwnerId &&
        task.user_id &&
        task.user_id !== expectedOfficeOwnerId
      ) {
        return false;
      }
      if (state.isAssistant && state.effectiveViewMode === "assigned") {
        return isRecordAssignedToAssistant(task, profile);
      }
      return true;
    })
    .map((task) => redactTaskForUser(task, permissions, profile));
};

export const filterCaseTasksForUser = (
  tasks: CaseTask[] | undefined,
  permissions?: Partial<Permissions> | null,
  profile?: Partial<Profile> | null,
  requestedViewMode: TasksAndSessionsViewMode = "all",
): CaseTask[] => {
  if (!Array.isArray(tasks)) return [];
  const state = getTaskAndSessionVisibilityState({
    permissions,
    profile,
    requestedViewMode,
  });

  if (!state.canViewTasks) return [];

  if (state.isAssistant && state.effectiveViewMode === "assigned") {
    return tasks.filter((t) => isRecordAssignedToAssistant(t, profile));
  }
  return tasks;
};

export const filterSessionsForUser = <T extends Partial<Session>>(
  sessions: T[],
  permissions?: Partial<Permissions> | null,
  profile?: Partial<Profile> | null,
  requestedViewMode: TasksAndSessionsViewMode = "all",
  expectedOfficeOwnerId?: string | null,
): T[] => {
  if (!Array.isArray(sessions)) return [];
  const state = getTaskAndSessionVisibilityState({
    permissions,
    profile,
    requestedViewMode,
  });

  if (!state.canViewSessions) return [];

  return sessions
    .filter((session) => {
      if (
        expectedOfficeOwnerId &&
        session.user_id &&
        session.user_id !== expectedOfficeOwnerId
      ) {
        return false;
      }
      if (state.isAssistant && state.effectiveViewMode === "assigned") {
        return isRecordAssignedToAssistant(session, profile);
      }
      return true;
    })
    .map((session) => redactSessionForUser(session, permissions, profile));
};

export const sanitizeClientsHierarchyForUser = (
  clients: Client[],
  permissions?: Partial<Permissions> | null,
  profile?: Partial<Profile> | null,
  requestedViewMode: TasksAndSessionsViewMode = "all",
  expectedOfficeOwnerId?: string | null,
): Client[] => {
  if (!Array.isArray(clients)) return [];
  const state = getTaskAndSessionVisibilityState({
    permissions,
    profile,
    requestedViewMode,
  });

  if (state.isAssistant && !state.canViewClients) {
    return [];
  }

  return clients
    .filter((client) => {
      if (
        expectedOfficeOwnerId &&
        client.user_id &&
        client.user_id !== expectedOfficeOwnerId
      ) {
        return false;
      }
      return true;
    })
    .map((client) => {
      if (state.isAssistant && !state.canViewCases) {
        return { ...client, cases: [] };
      }
      return {
        ...client,
        cases: (client.cases || []).map((cs: Case) => ({
          ...cs,
          tasks: filterCaseTasksForUser(
            cs.tasks,
            permissions,
            profile,
            requestedViewMode,
          ),
          stages: (cs.stages || []).map((st) => ({
            ...st,
            sessions: filterSessionsForUser(
              st.sessions || [],
              permissions,
              profile,
              requestedViewMode,
              expectedOfficeOwnerId,
            ),
          })),
        })),
      };
    });
};

export const enforceVisibilityOnFlatData = <T extends VisibilityFlatData>(
  flatData: T,
  permissions?: Partial<Permissions> | null,
  profile?: Partial<Profile> | null,
  expectedOfficeOwnerId?: string | null,
): T => {
  if (!flatData || !isAssistantProfile(profile)) {
    return flatData;
  }

  const normalizedPerms = normalizePermissions(permissions, profile);
  const state = getTaskAndSessionVisibilityState({
    permissions: normalizedPerms,
    profile,
    requestedViewMode: "all",
  });

  const ownerId =
    expectedOfficeOwnerId || profile?.lawyer_id || undefined;

  const filterByOffice = <R extends { user_id?: string | null }>(rows?: R[]): R[] => {
    if (!Array.isArray(rows)) return [];
    if (!ownerId) return rows;
    return rows.filter((r) => !r.user_id || r.user_id === ownerId);
  };

  const allowedClients = state.canViewClients
    ? filterByOffice(flatData.clients)
    : [];
  const allowedClientIds = new Set(allowedClients.map((c) => c.id));

  const allowedCases = state.canViewCases
    ? filterByOffice(flatData.cases)
        .filter((cs) => !cs.client_id || allowedClientIds.has(cs.client_id))
        .map((cs) => ({
          ...cs,
          tasks: filterCaseTasksForUser(
            cs.tasks,
            normalizedPerms,
            profile,
            state.effectiveViewMode,
          ),
        }))
    : [];
  const allowedCaseIds = new Set(allowedCases.map((cs) => cs.id));

  const allowedStages = state.canViewCases
    ? filterByOffice(flatData.stages).filter(
        (st) => !st.case_id || allowedCaseIds.has(st.case_id),
      )
    : [];

  const allowedSessions = filterSessionsForUser(
    filterByOffice(flatData.sessions),
    normalizedPerms,
    profile,
    state.effectiveViewMode,
    ownerId,
  );

  const allowedTasks = filterAdminTasksForUser(
    filterByOffice(flatData.admin_tasks),
    normalizedPerms,
    profile,
    state.effectiveViewMode,
    ownerId,
  );

  const canViewFinance = Boolean(normalizedPerms.can_view_finance);
  const canViewDocs =
    Boolean(normalizedPerms.can_view_documents) && state.canViewCases;

  return {
    ...flatData,
    clients: allowedClients,
    cases: allowedCases,
    stages: allowedStages,
    sessions: allowedSessions,
    admin_tasks: allowedTasks,
    accounting_entries: canViewFinance
      ? filterByOffice(flatData.accounting_entries)
      : [],
    invoices: canViewFinance ? filterByOffice(flatData.invoices) : [],
    invoice_items: canViewFinance ? filterByOffice(flatData.invoice_items) : [],
    case_documents: canViewDocs ? filterByOffice(flatData.case_documents) : [],
    stage_rollovers:
      state.canViewCases && state.canViewClients
        ? filterByOffice(flatData.stage_rollovers)
        : [],
  };
};

export const enforceVisibilityOnAppData = (
  appData: AppData,
  permissions?: Partial<Permissions> | null,
  profile?: Partial<Profile> | null,
  requestedViewMode: TasksAndSessionsViewMode = "all",
  expectedOfficeOwnerId?: string | null,
): AppData => {
  if (!appData || !isAssistantProfile(profile)) {
    return appData;
  }

  const normalizedPerms = normalizePermissions(permissions, profile);
  const state = getTaskAndSessionVisibilityState({
    permissions: normalizedPerms,
    profile,
    requestedViewMode,
  });

  const ownerId =
    expectedOfficeOwnerId || profile?.lawyer_id || undefined;

  const filteredClients = sanitizeClientsHierarchyForUser(
    appData.clients || [],
    normalizedPerms,
    profile,
    state.effectiveViewMode,
    ownerId,
  );

  const standaloneSessions =
    state.canViewSessions && (!state.canViewClients || !state.canViewCases)
      ? filterSessionsForUser(
          appData.standalone_sessions ||
            (appData.clients || []).flatMap((c) =>
              (c.cases || []).flatMap((cs) =>
                (cs.stages || []).flatMap((st) =>
                  (st.sessions || []).map((s) => ({
                    ...s,
                    client_id: c.id,
                    client_name: s.client_name || c.name,
                    opponent_name: s.opponent_name || cs.opponent_name,
                    case_id: cs.id,
                    case_subject: cs.subject,
                    case_status: cs.status || "active",
                    case_number: s.case_number || st.case_number || cs.subject || cs.id,
                    court: s.court || st.court || "غير محدد",
                    stage_id: s.stage_id || st.id,
                    stage_decision_date: st.decision_date,
                  })),
                ),
              ),
            ),
          normalizedPerms,
          profile,
          state.effectiveViewMode,
          ownerId,
        )
      : undefined;

  const filteredTasks = filterAdminTasksForUser(
    appData.admin_tasks || [],
    normalizedPerms,
    profile,
    state.effectiveViewMode,
    ownerId,
  );

  const canViewFinance = Boolean(normalizedPerms.can_view_finance);
  const canViewDocs =
    Boolean(normalizedPerms.can_view_documents) && state.canViewCases;

  return {
    ...appData,
    clients: filteredClients,
    admin_tasks: filteredTasks,
    standalone_sessions: standaloneSessions,
    accounting_entries: canViewFinance
      ? (appData.accounting_entries || []).filter(
          (e) => !ownerId || !e.user_id || e.user_id === ownerId,
        )
      : [],
    invoices: canViewFinance
      ? (appData.invoices || []).filter(
          (i) => !ownerId || !i.user_id || i.user_id === ownerId,
        )
      : [],
    documents: canViewDocs
      ? (appData.documents || []).filter(
          (d) => !ownerId || !d.user_id || d.user_id === ownerId,
        )
      : [],
    stage_rollovers:
      state.canViewCases && state.canViewClients
        ? (appData.stage_rollovers || []).filter(
            (r) => !ownerId || !r.user_id || r.user_id === ownerId,
          )
        : [],
  };
};

export const canAccessSpecificRecord = ({
  table,
  record,
  permissions,
  profile,
  expectedOfficeOwnerId,
}: {
  table: "admin_tasks" | "sessions" | "clients" | "cases" | "stages";
  record: any;
  permissions?: Partial<Permissions> | null;
  profile?: Partial<Profile> | null;
  expectedOfficeOwnerId?: string | null;
}): boolean => {
  if (!record) return false;
  const isAssistant = isAssistantProfile(profile);
  const ownerId = expectedOfficeOwnerId || profile?.lawyer_id || profile?.id;

  if (ownerId && record.user_id && record.user_id !== ownerId) {
    return false;
  }

  if (!isAssistant) return true;

  const state = getTaskAndSessionVisibilityState({
    permissions,
    profile,
    requestedViewMode: "all",
  });

  switch (table) {
    case "admin_tasks":
      if (!state.canViewTasks) return false;
      if (state.isManagerRestricted) {
        return isRecordAssignedToAssistant(record, profile);
      }
      return true;
    case "sessions":
      if (!state.canViewSessions) return false;
      if (state.isManagerRestricted) {
        return isRecordAssignedToAssistant(record, profile);
      }
      return true;
    case "clients":
      return state.canViewClients;
    case "cases":
    case "stages":
      return state.canViewCases && state.canViewClients;
    default:
      return false;
  }
};

export interface AdminUserGroup<T extends Partial<Profile> = Profile> {
  lawyer: T;
  assistants: T[];
  isParentMatchedFilter: boolean;
}

export const groupUsersForAdminTable = <
  T extends Pick<Profile, "id" | "role" | "lawyer_id" | "created_at"> & Partial<Profile>,
>(
  allUsers: T[],
  filteredUsers: T[],
  getDateMs: (createdAt?: Date | string) => number = (d) =>
    d ? new Date(d).getTime() || 0 : 0,
): { groups: AdminUserGroup<T>[]; orphanAssistants: T[] } => {
  const matchedLawyers = filteredUsers.filter((u) => !u.lawyer_id);
  const matchedLawyerIds = new Set(matchedLawyers.map((l) => l.id));
  const allUsersById = new Map(allUsers.map((u) => [u.id, u]));

  const assistantMap = new Map<string, T[]>();
  filteredUsers
    .filter((u) => Boolean(u.lawyer_id))
    .forEach((assistant) => {
      const lawyerId = assistant.lawyer_id!;
      if (!assistantMap.has(lawyerId)) {
        assistantMap.set(lawyerId, []);
      }
      assistantMap.get(lawyerId)!.push(assistant);
    });

  const extraParentLawyers: T[] = [];
  const orphanAssistants: T[] = [];

  assistantMap.forEach((assistantsForLawyer, lawyerId) => {
    if (matchedLawyerIds.has(lawyerId)) return;
    const parentInAllUsers = allUsersById.get(lawyerId);
    if (parentInAllUsers && !parentInAllUsers.lawyer_id) {
      extraParentLawyers.push(parentInAllUsers);
    } else {
      orphanAssistants.push(...assistantsForLawyer);
    }
  });

  const combinedLawyers = [...matchedLawyers, ...extraParentLawyers];
  const sortedLawyers = combinedLawyers.sort((a, b) => {
    if (a.role === "admin" && b.role !== "admin") return -1;
    if (a.role !== "admin" && b.role === "admin") return 1;
    return getDateMs(b.created_at) - getDateMs(a.created_at);
  });

  return {
    groups: sortedLawyers.map((lawyer) => ({
      lawyer,
      assistants: assistantMap.get(lawyer.id) || [],
      isParentMatchedFilter: matchedLawyerIds.has(lawyer.id),
    })),
    orphanAssistants: orphanAssistants.sort(
      (a, b) => getDateMs(b.created_at) - getDateMs(a.created_at),
    ),
  };
};

