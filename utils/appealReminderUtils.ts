import { Appointment, Case, Client, Session, Stage } from "../types";

export const APPEAL_REMINDER_TITLE = "موعد الطعن";
export const APPEAL_REMINDER_PROMPT_TITLE = "تذكير بموعد الطعن";
export const APPEAL_REMINDER_PROMPT_MESSAGE =
  "تم حسم الجلسة، هل تحتاج إلى تذكير بالطعن؟";
export const APPEAL_REMINDER_CONFIRM_TEXT = "نعم، أريد تذكيراً بالطعن.";
export const APPEAL_REMINDER_CANCEL_TEXT = "لا، شكراً.";

export interface AppealAppointmentPrefill {
  title: string;
  date: string;
  time: string;
  importance: "normal" | "important" | "urgent";
  reminder_time_in_minutes: number;
  assignee: string;
  notes: string;
  client_id?: string;
  client_name?: string;
  case_id?: string;
  case_subject?: string;
  case_number?: string;
  court?: string;
  stage_id?: string;
  session_id?: string;
}

export interface AppointmentFormState {
  title: string;
  date: string;
  time: string;
  importance: "normal" | "important" | "urgent";
  reminder_time_in_minutes: number;
  assignee: string;
  notes: string;
  client_id?: string;
  client_name?: string;
  case_id?: string;
  case_subject?: string;
  case_number?: string;
  court?: string;
  stage_id?: string;
  session_id?: string;
}

export interface AppealPromptEligibilityParams {
  previousDecisionDate?: string | null;
  nextDecisionDate?: string | null;
  canAddAppointment: boolean;
  canViewAgenda: boolean;
  isDuplicateSubmission?: boolean;
}

const hasNonEmptyString = (val?: string | null): boolean =>
  typeof val === "string" && val.trim().length > 0;

export const shouldPromptAppealReminder = (
  params: AppealPromptEligibilityParams,
): boolean => {
  if (params.isDuplicateSubmission) return false;
  if (!params.canAddAppointment || !params.canViewAgenda) return false;
  // Trigger ONLY on new transition from undecided -> decided
  if (hasNonEmptyString(params.previousDecisionDate)) return false;
  if (!hasNonEmptyString(params.nextDecisionDate)) return false;
  return true;
};

export interface SessionDecisionContext {
  client?: Client;
  caseItem?: Case;
  stage?: Stage;
}

export const findSessionDecisionContext = (
  clients: Client[],
  session: Pick<Session, "id" | "stage_id">,
): SessionDecisionContext => {
  if (!Array.isArray(clients)) return {};
  for (const client of clients) {
    for (const caseItem of client.cases || []) {
      for (const stage of caseItem.stages || []) {
        if (session.stage_id && stage.id === session.stage_id) {
          return { client, caseItem, stage };
        }
        if (
          Array.isArray(stage.sessions) &&
          stage.sessions.some((s) => s.id === session.id)
        ) {
          return { client, caseItem, stage };
        }
      }
    }
  }
  return {};
};

export const resolveAppealAssignee = (options: {
  sessionAssignee?: string | null;
  isManagerRestricted?: boolean;
  currentUserFullName?: string | null;
}): string => {
  const { sessionAssignee, isManagerRestricted, currentUserFullName } = options;
  if (isManagerRestricted && hasNonEmptyString(currentUserFullName)) {
    return currentUserFullName!.trim();
  }
  if (hasNonEmptyString(sessionAssignee)) {
    return sessionAssignee!.trim();
  }
  return "بدون تخصيص";
};

export const buildAppealAppointmentPrefill = (options: {
  session: Session;
  stage?: Stage | null;
  caseItem?: Case | null;
  client?: Client | null;
  isManagerRestricted?: boolean;
  currentUserFullName?: string | null;
}): AppealAppointmentPrefill => {
  const {
    session,
    stage,
    caseItem,
    client,
    isManagerRestricted,
    currentUserFullName,
  } = options;

  const clientName =
    (client?.name || session.client_name || "").trim() || undefined;
  const caseSubject = (caseItem?.subject || "").trim() || undefined;
  const caseNumber =
    (stage?.case_number || session.case_number || "").trim() || undefined;
  const court = (stage?.court || session.court || "").trim() || undefined;

  return {
    title: APPEAL_REMINDER_TITLE,
    date: "",
    time: "",
    importance: "important",
    reminder_time_in_minutes: 15,
    assignee: resolveAppealAssignee({
      sessionAssignee: session.assignee,
      isManagerRestricted,
      currentUserFullName,
    }),
    notes: "",
    client_id: client?.id,
    client_name: clientName,
    case_id: caseItem?.id,
    case_subject: caseSubject,
    case_number: caseNumber,
    court,
    stage_id: stage?.id || session.stage_id,
    session_id: session.id,
  };
};

export const createEmptyAppointmentForm = (options?: {
  defaultDate?: string;
  isManagerRestricted?: boolean;
  currentUserFullName?: string | null;
}): AppointmentFormState => ({
  title: "",
  date: options?.defaultDate || "",
  time: "",
  importance: "normal",
  reminder_time_in_minutes: 15,
  assignee:
    options?.isManagerRestricted && hasNonEmptyString(options.currentUserFullName)
      ? options.currentUserFullName!.trim()
      : "بدون تخصيص",
  notes: "",
});

export const applyAppealPrefillToForm = (
  prefill: AppealAppointmentPrefill,
  options?: {
    isManagerRestricted?: boolean;
    currentUserFullName?: string | null;
  },
): AppointmentFormState => ({
  title: prefill.title || APPEAL_REMINDER_TITLE,
  date: prefill.date || "",
  time: prefill.time || "",
  importance: prefill.importance || "important",
  reminder_time_in_minutes:
    typeof prefill.reminder_time_in_minutes === "number"
      ? prefill.reminder_time_in_minutes
      : 15,
  assignee: resolveAppealAssignee({
    sessionAssignee: prefill.assignee,
    isManagerRestricted: options?.isManagerRestricted,
    currentUserFullName: options?.currentUserFullName,
  }),
  notes: prefill.notes || "",
  client_id: prefill.client_id,
  client_name: prefill.client_name,
  case_id: prefill.case_id,
  case_subject: prefill.case_subject,
  case_number: prefill.case_number,
  court: prefill.court,
  stage_id: prefill.stage_id,
  session_id: prefill.session_id,
});

export const APPOINTMENT_META_KEYS = [
  "notes",
  "client_id",
  "client_name",
  "case_id",
  "case_subject",
  "case_number",
  "court",
  "stage_id",
  "session_id",
] as const;

const APT_META_REGEX = /<!--APT_META:([\s\S]*?)-->/g;

export const stripAppointmentMetadataMarker = (title?: string | null): string => {
  if (typeof title !== "string") return "";
  return title.replace(APT_META_REGEX, "").trim();
};

export const decodeAppointmentMetadata = <T extends Record<string, any>>(
  apt: T,
): T & Partial<Appointment> => {
  if (!apt || typeof apt !== "object") return apt;

  const rawTitle = typeof apt.title === "string" ? apt.title : "";
  let parsedMeta: Record<string, string> = {};

  const matches = Array.from(rawTitle.matchAll(/<!--APT_META:([\s\S]*?)-->/g));
  for (const m of matches) {
    if (!m[1]) continue;
    try {
      const candidate = JSON.parse(m[1]);
      if (candidate && typeof candidate === "object") {
        parsedMeta = { ...parsedMeta, ...candidate };
      }
    } catch {
      // Ignore malformed markers gracefully
    }
  }

  const cleanTitle = stripAppointmentMetadataMarker(rawTitle);
  const result: Record<string, any> = {
    ...apt,
    title: cleanTitle,
  };

  for (const key of APPOINTMENT_META_KEYS) {
    const explicitVal =
      typeof apt[key] === "string" && apt[key].trim().length > 0
        ? apt[key].trim()
        : undefined;
    const markerVal =
      typeof parsedMeta[key] === "string" && parsedMeta[key].trim().length > 0
        ? parsedMeta[key].trim()
        : undefined;
    const resolved = explicitVal ?? markerVal;
    if (resolved !== undefined) {
      result[key] = resolved;
    } else if (key in result && result[key] === undefined) {
      delete result[key];
    }
  }

  return result as T & Partial<Appointment>;
};

export const encodeAppointmentTitleWithMetadata = (
  apt: Partial<Appointment>,
): string => {
  const cleanTitle = stripAppointmentMetadataMarker(apt.title || "");
  const metaPayload: Record<string, string> = {};

  for (const key of APPOINTMENT_META_KEYS) {
    const val = (apt as any)[key];
    if (typeof val === "string" && val.trim().length > 0) {
      metaPayload[key] = val.trim();
    }
  }

  if (Object.keys(metaPayload).length === 0) {
    return cleanTitle;
  }

  return `${cleanTitle}\n<!--APT_META:${JSON.stringify(metaPayload)}-->`;
};

export const buildAppointmentSubtitle = (
  apt: Partial<Appointment>,
): string | null => {
  const parts: string[] = [];
  if (hasNonEmptyString(apt.client_name)) {
    parts.push(`الموكل: ${apt.client_name!.trim()}`);
  }
  if (hasNonEmptyString(apt.case_subject)) {
    parts.push(`القضية: ${apt.case_subject!.trim()}`);
  }
  if (hasNonEmptyString(apt.case_number)) {
    parts.push(`أساس: ${apt.case_number!.trim()}`);
  }
  if (hasNonEmptyString(apt.court)) {
    parts.push(`المحكمة: ${apt.court!.trim()}`);
  }
  return parts.length > 0 ? parts.join(" • ") : null;
};
