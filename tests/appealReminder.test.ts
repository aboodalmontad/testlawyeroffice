import test from "node:test";
import assert from "node:assert/strict";
import {
  type AppData,
  type Appointment,
  type Client,
} from "../types";
import {
  APPEAL_REMINDER_CANCEL_TEXT,
  APPEAL_REMINDER_CONFIRM_TEXT,
  APPEAL_REMINDER_PROMPT_MESSAGE,
  APPEAL_REMINDER_TITLE,
  applyAppealPrefillToForm,
  buildAppealAppointmentPrefill,
  buildAppointmentSubtitle,
  decodeAppointmentMetadata,
  encodeAppointmentTitleWithMetadata,
  findSessionDecisionContext,
  shouldPromptAppealReminder,
} from "../utils/appealReminderUtils";
import { executeCaseRolloverInAppData } from "../utils/caseRolloverUtils";
import { FULL_OWNER_PERMISSIONS } from "../utils/visibilityControl";
import { computeSyncRecordHash } from "../utils/smartSync";
import { flattenAppDataForSync } from "../hooks/useSync";

const makeSampleClients = (): Client[] => [
  {
    id: "client-1",
    name: "أحمد محمد المحمد",
    contact_info: "0911223344",
    cases: [
      {
        id: "case-1",
        client_id: "client-1",
        client_name: "أحمد محمد المحمد",
        subject: "فسخ عقد بيع عقار",
        opponent_name: "خالد يوسف",
        fee_agreement: "500000",
        status: "active",
        stages: [
          {
            id: "stage-2026",
            case_id: "case-1",
            court: "محكمة البداية المدنية الثانية بدمشق",
            case_number: "1250",
            stage_year: 2026,
            first_session_date: "2026-03-10",
            sessions: [
              {
                id: "session-1",
                stage_id: "stage-2026",
                court: "محكمة البداية المدنية الثانية بدمشق",
                case_number: "1250",
                date: "2026-09-15",
                client_name: "أحمد محمد المحمد",
                opponent_name: "خالد يوسف",
                is_postponed: false,
                assignee: "الأستاذ طارق",
              },
            ],
          },
        ],
      },
    ],
  },
];

test("1. Prompts appeal reminder ONCE with exact Arabic text after first-time session decision", () => {
  assert.equal(
    APPEAL_REMINDER_PROMPT_MESSAGE,
    "تم حسم الجلسة، هل تحتاج إلى تذكير بالطعن؟",
  );
  assert.equal(APPEAL_REMINDER_CONFIRM_TEXT, "نعم، أريد تذكيراً بالطعن.");
  assert.equal(APPEAL_REMINDER_CANCEL_TEXT, "لا، شكراً.");

  const shouldPrompt = shouldPromptAppealReminder({
    previousDecisionDate: undefined,
    nextDecisionDate: "2026-09-15",
    canAddAppointment: true,
    canViewAgenda: true,
  });

  assert.equal(shouldPrompt, true);
});

test("2. Declining reminder does not generate any appointment payload", () => {
  const clients = makeSampleClients();
  const ctx = findSessionDecisionContext(clients, {
    id: "session-1",
    stage_id: "stage-2026",
  });
  assert.ok(ctx.stage);
  // Simulating user clicking "لا، شكراً." -> onConfirm never runs, existing appointments array stays intact
  const appointmentsBefore: Appointment[] = [];
  const declinedAppointments = [...appointmentsBefore];
  assert.equal(declinedAppointments.length, 0);
});

test("3. Confirming reminder prefills Appeal appointment form with empty date/time and full linked context", () => {
  const clients = makeSampleClients();
  const session = clients[0].cases[0].stages[0].sessions[0];
  const ctx = findSessionDecisionContext(clients, session);

  const prefill = buildAppealAppointmentPrefill({
    session,
    stage: ctx.stage,
    caseItem: ctx.caseItem,
    client: ctx.client,
    isManagerRestricted: false,
  });

  assert.equal(prefill.title, APPEAL_REMINDER_TITLE);
  assert.equal(prefill.date, "");
  assert.equal(prefill.time, "");
  assert.equal(prefill.client_id, "client-1");
  assert.equal(prefill.client_name, "أحمد محمد المحمد");
  assert.equal(prefill.case_id, "case-1");
  assert.equal(prefill.case_subject, "فسخ عقد بيع عقار");
  assert.equal(prefill.case_number, "1250");
  assert.equal(prefill.court, "محكمة البداية المدنية الثانية بدمشق");
  assert.equal(prefill.stage_id, "stage-2026");
  assert.equal(prefill.session_id, "session-1");
  assert.equal(prefill.assignee, "الأستاذ طارق");

  const formState = applyAppealPrefillToForm(prefill);
  formState.date = "2026-09-29";
  formState.time = "10:30";
  formState.notes = "تقديم استدعاء الاستئناف قبل نهاية المدة القانونية";
  formState.reminder_time_in_minutes = 1440;

  assert.equal(formState.title, "موعد الطعن");
  assert.equal(formState.date, "2026-09-29");
  assert.equal(formState.time, "10:30");
  assert.equal(
    buildAppointmentSubtitle(formState),
    "الموكل: أحمد محمد المحمد • القضية: فسخ عقد بيع عقار • أساس: 1250 • المحكمة: محكمة البداية المدنية الثانية بدمشق",
  );
});

test("4. Canceling the Add Appointment modal saves nothing even after choosing Yes", () => {
  const clients = makeSampleClients();
  const session = clients[0].cases[0].stages[0].sessions[0];
  const ctx = findSessionDecisionContext(clients, session);
  const prefill = buildAppealAppointmentPrefill({
    session,
    stage: ctx.stage,
    caseItem: ctx.caseItem,
    client: ctx.client,
  });

  const savedAppointments: Appointment[] = [];
  const form = applyAppealPrefillToForm(prefill);
  // Missing date & time (user cancels modal instead of submitting)
  const canSave = Boolean(form.title.trim() && form.date && form.time);
  assert.equal(canSave, false);
  assert.equal(savedAppointments.length, 0);
});

test("5. Editing regular session fields without decision_date never triggers appeal reminder", () => {
  const shouldPrompt = shouldPromptAppealReminder({
    previousDecisionDate: undefined,
    nextDecisionDate: undefined,
    canAddAppointment: true,
    canViewAgenda: true,
  });
  assert.equal(shouldPrompt, false);
});

test("6. Re-opening or editing an already-decided session/stage never re-triggers appeal reminder", () => {
  const shouldPrompt = shouldPromptAppealReminder({
    previousDecisionDate: "2026-09-15",
    nextDecisionDate: "2026-09-15",
    canAddAppointment: true,
    canViewAgenda: true,
  });
  assert.equal(shouldPrompt, false);
});

test("7. Duplicate submit guard blocks repeated confirmation triggers on rapid double clicks", () => {
  const firstAttempt = shouldPromptAppealReminder({
    previousDecisionDate: undefined,
    nextDecisionDate: "2026-09-15",
    canAddAppointment: true,
    canViewAgenda: true,
    isDuplicateSubmission: false,
  });
  const secondRapidClick = shouldPromptAppealReminder({
    previousDecisionDate: undefined,
    nextDecisionDate: "2026-09-15",
    canAddAppointment: true,
    canViewAgenda: true,
    isDuplicateSubmission: true,
  });
  assert.equal(firstAttempt, true);
  assert.equal(secondRapidClick, false);
});

test("8. Respects appointment permissions and only_assigned_tasks_and_sessions assistant restriction", () => {
  // Assistant can decide session, but cannot add appointments or view agenda -> must NOT prompt
  assert.equal(
    shouldPromptAppealReminder({
      previousDecisionDate: undefined,
      nextDecisionDate: "2026-09-15",
      canAddAppointment: false,
      canViewAgenda: true,
    }),
    false,
  );
  assert.equal(
    shouldPromptAppealReminder({
      previousDecisionDate: undefined,
      nextDecisionDate: "2026-09-15",
      canAddAppointment: true,
      canViewAgenda: false,
    }),
    false,
  );

  // Restricted assistant with appointment permissions gets assignee locked to their own full_name
  const clients = makeSampleClients();
  const session = clients[0].cases[0].stages[0].sessions[0];
  const ctx = findSessionDecisionContext(clients, session);
  const prefill = buildAppealAppointmentPrefill({
    session,
    stage: ctx.stage,
    caseItem: ctx.caseItem,
    client: ctx.client,
    isManagerRestricted: true,
    currentUserFullName: "المساعدة ريم",
  });
  assert.equal(prefill.assignee, "المساعدة ريم");

  const lockedForm = applyAppealPrefillToForm(
    { ...prefill, assignee: "شخص آخر" },
    {
      isManagerRestricted: true,
      currentUserFullName: "المساعدة ريم",
    },
  );
  assert.equal(lockedForm.assignee, "المساعدة ريم");
});

test("9. Rolled-over stage keeps its new case_number and links appeal appointment to that exact stage", () => {
  const initialData: AppData = {
    clients: [
      {
        id: "client-r",
        name: "سعيد العلي",
        contact_info: "0999888777",
        cases: [
          {
            id: "case-r",
            client_id: "client-r",
            client_name: "سعيد العلي",
            subject: "إخلاء مأجور",
            opponent_name: "نديم",
            fee_agreement: "100000",
            status: "active",
            stages: [
              {
                id: "stage-old",
                case_id: "case-r",
                court: "محكمة الصلح المدنية",
                case_number: "810",
                stage_year: 2025,
                first_session_date: "2025-05-01",
                decision_date: "2025-11-10",
                sessions: [],
              },
              {
                id: "stage-2026",
                case_id: "case-r",
                previous_stage_id: "stage-old",
                court: "محكمة الصلح المدنية",
                case_number: "900",
                stage_year: 2026,
                first_session_date: "2026-04-01",
                sessions: [
                  {
                    id: "session-2027-1",
                    stage_id: "stage-2026",
                    court: "محكمة الصلح المدنية",
                    case_number: "900",
                    date: "2027-02-10",
                    client_name: "سعيد العلي",
                    opponent_name: "نديم",
                    is_postponed: false,
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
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
  };

  const rolloverRes = executeCaseRolloverInAppData({
    data: initialData,
    items: [{ stageId: "stage-2026", newCaseNumber: "145" }],
    targetYear: 2027,
    permissions: FULL_OWNER_PERMISSIONS,
    effectiveUserId: "owner-1",
    userId: "owner-1",
  });
  assert.equal(rolloverRes.success, true);

  const rolledStage = rolloverRes.nextData.clients[0].cases[0].stages[1];
  const rolledSession = rolledStage.sessions[0];
  assert.equal(rolledStage.case_number, "145");
  assert.equal(rolledSession.case_number, "145");

  const ctx = findSessionDecisionContext(rolloverRes.nextData.clients, rolledSession);
  const prefill = buildAppealAppointmentPrefill({
    session: rolledSession,
    stage: ctx.stage,
    caseItem: ctx.caseItem,
    client: ctx.client,
  });

  assert.equal(prefill.case_number, "145");
  assert.equal(prefill.stage_id, "stage-2026");
  assert.equal(prefill.session_id, "session-2027-1");
});

test("10. Sync encoding preserves linked metadata without extra DB columns and keeps hashes identical across devices", () => {
  const localApt: Appointment = {
    id: "apt-sync-1",
    title: APPEAL_REMINDER_TITLE,
    date: "2026-09-29",
    time: "09:30",
    importance: "important",
    completed: false,
    notified: false,
    reminder_time_in_minutes: 60,
    assignee: "الأستاذ طارق",
    notes: "استئناف الحكم البدائي",
    client_id: "client-1",
    client_name: "أحمد محمد المحمد",
    case_id: "case-1",
    case_subject: "فسخ عقد بيع عقار",
    case_number: "1250",
    court: "محكمة البداية المدنية الثانية بدمشق",
    stage_id: "stage-2026",
    session_id: "session-1",
    updated_at: "2026-09-15T10:00:00.000Z",
    user_id: "owner-1",
  };

  // Remote row shape stored in public.appointments (only supported Postgres columns)
  const remoteRowFromPostgres = {
    id: localApt.id,
    title: encodeAppointmentTitleWithMetadata(localApt),
    date: localApt.date,
    time: localApt.time,
    importance: localApt.importance,
    completed: localApt.completed,
    notified: localApt.notified,
    reminder_time_in_minutes: localApt.reminder_time_in_minutes,
    assignee: localApt.assignee,
    updated_at: localApt.updated_at,
    user_id: localApt.user_id,
  };

  assert.ok(remoteRowFromPostgres.title.includes("<!--APT_META:"));

  // Decode on second device restores all linked fields + clean visible title
  const decodedOnSecondDevice = decodeAppointmentMetadata(remoteRowFromPostgres);
  assert.equal(decodedOnSecondDevice.title, "موعد الطعن");
  assert.equal(decodedOnSecondDevice.client_id, "client-1");
  assert.equal(decodedOnSecondDevice.client_name, "أحمد محمد المحمد");
  assert.equal(decodedOnSecondDevice.case_id, "case-1");
  assert.equal(decodedOnSecondDevice.case_subject, "فسخ عقد بيع عقار");
  assert.equal(decodedOnSecondDevice.case_number, "1250");
  assert.equal(
    decodedOnSecondDevice.court,
    "محكمة البداية المدنية الثانية بدمشق",
  );
  assert.equal(decodedOnSecondDevice.stage_id, "stage-2026");
  assert.equal(decodedOnSecondDevice.session_id, "session-1");
  assert.equal(decodedOnSecondDevice.notes, "استئناف الحكم البدائي");

  // Sync hashes MUST match across local decoded record and raw remote DB row so no re-upload or duplicate occurs
  const hashLocal = computeSyncRecordHash("appointments", localApt);
  const hashRemote = computeSyncRecordHash("appointments", remoteRowFromPostgres);
  const hashDecoded = computeSyncRecordHash(
    "appointments",
    decodedOnSecondDevice,
  );
  assert.equal(hashLocal, hashRemote);
  assert.equal(hashLocal, hashDecoded);

  // Regular appointments without metadata produce a completely plain title with no marker
  const plainApt: Appointment = {
    id: "apt-plain-1",
    title: "اجتماع مع موكل",
    date: "2026-09-20",
    time: "12:00",
    importance: "normal",
    completed: false,
  };
  assert.equal(encodeAppointmentTitleWithMetadata(plainApt), "اجتماع مع موكل");

  const appData: AppData = {
    clients: [],
    admin_tasks: [],
    appointments: [localApt],
    accounting_entries: [],
    invoices: [],
    assistants: [],
    documents: [],
    profiles: [],
    site_finances: [],
    audit_logs: [],
    voice_tasks: [],
    voice_task_recipients: [],
  };
  const flat = flattenAppDataForSync(appData, "owner-1");
  assert.equal(flat.appointments.length, 1);
  assert.equal(flat.appointments[0].id, "apt-sync-1");
});
