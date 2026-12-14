import test from "node:test";
import assert from "node:assert/strict";
import {
  type AdminTask,
  type AppData,
  type Client,
  type Permissions,
  type Profile,
  type Session,
  default_permissions,
} from "../types";
import {
  canAccessSpecificRecord,
  enforceVisibilityOnAppData,
  enforceVisibilityOnFlatData,
  filterAdminTasksForUser,
  filterSessionsForUser,
  getTaskAndSessionVisibilityState,
  normalizePermissions,
} from "../utils/visibilityControl";

const OWNER_ID = "lawyer-office-1";
const OTHER_OFFICE_ID = "lawyer-office-2";

const makeOwnerProfile = (): Profile => ({
  id: OWNER_ID,
  full_name: "الأستاذ طارق المدير",
  mobile_number: "0999000111",
  is_approved: true,
  is_active: true,
  subscription_start_date: null,
  subscription_end_date: null,
  role: "user",
  lawyer_id: null,
  permissions: null,
});

const makeAssistantProfile = (
  overrides: Partial<Profile> = {},
  permOverrides: Partial<Permissions> = {},
): Profile => ({
  id: "assistant-1",
  full_name: "سارة  المساعدة",
  mobile_number: "0999000222",
  is_approved: true,
  is_active: true,
  subscription_start_date: null,
  subscription_end_date: null,
  role: "user",
  lawyer_id: OWNER_ID,
  permissions: {
    ...default_permissions,
    can_view_agenda: true,
    can_view_clients: true,
    can_view_cases: true,
    can_view_sessions: true,
    can_view_admin_tasks: true,
    only_assigned_tasks_and_sessions: false,
    ...permOverrides,
  },
  ...overrides,
});

const makeSampleTasks = (): AdminTask[] => [
  {
    id: "task-assigned-1",
    user_id: OWNER_ID,
    task: "تجهيز مذكرة الرد",
    due_date: "2026-12-14",
    completed: false,
    importance: "urgent",
    assignee: "سارة المساعدة",
    case_id: "case-1",
  },
  {
    id: "task-unassigned-1",
    user_id: OWNER_ID,
    task: "استلام نسخة الحكم",
    due_date: "2026-12-15",
    completed: false,
    importance: "normal",
    assignee: "بدون تخصيص",
    case_id: "case-1",
  },
  {
    id: "task-all-1",
    user_id: OWNER_ID,
    task: "ترتيب الأرشيف الأسبوعي",
    due_date: "2026-12-16",
    completed: false,
    importance: "important",
    assignee: "الجميع",
  },
  {
    id: "task-other-assistant",
    user_id: OWNER_ID,
    task: "مراجعة السجل التجاري",
    due_date: "2026-12-17",
    completed: false,
    importance: "normal",
    assignee: "أحمد المساعد",
    case_id: "case-2",
  },
  {
    id: "task-foreign-office",
    user_id: OTHER_OFFICE_ID,
    task: "مهمة مكتب آخر",
    due_date: "2026-12-14",
    completed: false,
    importance: "urgent",
    assignee: "سارة المساعدة",
    case_id: "case-foreign",
  },
];

const makeSampleSessions = (): Session[] => [
  {
    id: "sess-assigned-upcoming",
    user_id: OWNER_ID,
    court: "بداية دمشق",
    case_number: "101/2026",
    date: "2026-12-20",
    client_id: "client-1",
    client_name: "شركة النور",
    opponent_name: "خصم أول",
    case_id: "case-1",
    case_subject: "دعوى تجارية",
    stage_id: "stage-1",
    is_postponed: false,
    assignee: "سارة المساعدة",
  },
  {
    id: "sess-assigned-postponed",
    user_id: OWNER_ID,
    court: "استئناف دمشق",
    case_number: "205/2026",
    date: "2026-12-01",
    next_session_date: "2026-12-25",
    client_id: "client-1",
    client_name: "شركة النور",
    opponent_name: "خصم أول",
    case_id: "case-1",
    case_subject: "دعوى تجارية",
    stage_id: "stage-1",
    is_postponed: true,
    assignee: "سارة  المساعدة",
  },
  {
    id: "sess-other-assistant",
    user_id: OWNER_ID,
    court: "صلح الجزاء",
    case_number: "333/2026",
    date: "2026-12-14",
    client_id: "client-2",
    client_name: "سامي العلي",
    opponent_name: "خصم ثاني",
    case_id: "case-2",
    case_subject: "إيجار",
    stage_id: "stage-2",
    is_postponed: false,
    assignee: "أحمد المساعد",
  },
  {
    id: "sess-all",
    user_id: OWNER_ID,
    court: "النقض",
    case_number: "444/2026",
    date: "2026-12-18",
    client_id: "client-2",
    client_name: "سامي العلي",
    opponent_name: "خصم ثاني",
    case_id: "case-2",
    case_subject: "إيجار",
    stage_id: "stage-2",
    is_postponed: false,
    assignee: "الجميع",
  },
  {
    id: "sess-foreign-office",
    user_id: OTHER_OFFICE_ID,
    court: "محكمة خارجية",
    case_number: "999/2026",
    date: "2026-12-14",
    client_id: "client-foreign",
    client_name: "موكل أجنبي",
    opponent_name: "خصم أجنبي",
    case_id: "case-foreign",
    case_subject: "قضية مكتب آخر",
    stage_id: "stage-foreign",
    is_postponed: false,
    assignee: "سارة المساعدة",
  },
];

const makeSampleClients = (sessions: Session[]): Client[] => [
  {
    id: "client-1",
    user_id: OWNER_ID,
    name: "شركة النور",
    contact_info: "0911111111",
    cases: [
      {
        id: "case-1",
        user_id: OWNER_ID,
        client_id: "client-1",
        client_name: "شركة النور",
        opponent_name: "خصم أول",
        subject: "دعوى تجارية",
        fee_agreement: "100000",
        status: "active",
        tasks: [
          {
            id: "case-task-1",
            task: "متابعة خبير",
            due_date: "2026-12-15",
            completed: false,
            importance: "important",
            assignee: "سارة المساعدة",
          },
          {
            id: "case-task-2",
            task: "دفع رسم استئناف",
            due_date: "2026-12-16",
            completed: false,
            importance: "normal",
            assignee: "أحمد المساعد",
          },
        ],
        stages: [
          {
            id: "stage-1",
            user_id: OWNER_ID,
            case_id: "case-1",
            court: "بداية دمشق",
            case_number: "101/2026",
            sessions: sessions.filter((s) => s.stage_id === "stage-1"),
          },
        ],
      },
    ],
  },
  {
    id: "client-2",
    user_id: OWNER_ID,
    name: "سامي العلي",
    contact_info: "0922222222",
    cases: [
      {
        id: "case-2",
        user_id: OWNER_ID,
        client_id: "client-2",
        client_name: "سامي العلي",
        opponent_name: "خصم ثاني",
        subject: "إيجار",
        fee_agreement: "50000",
        status: "active",
        tasks: [],
        stages: [
          {
            id: "stage-2",
            user_id: OWNER_ID,
            case_id: "case-2",
            court: "صلح الجزاء",
            case_number: "333/2026",
            sessions: sessions.filter((s) => s.stage_id === "stage-2"),
          },
        ],
      },
    ],
  },
  {
    id: "client-foreign",
    user_id: OTHER_OFFICE_ID,
    name: "موكل أجنبي",
    contact_info: "0933333333",
    cases: [
      {
        id: "case-foreign",
        user_id: OTHER_OFFICE_ID,
        client_id: "client-foreign",
        client_name: "موكل أجنبي",
        opponent_name: "خصم أجنبي",
        subject: "قضية مكتب آخر",
        fee_agreement: "0",
        status: "active",
        tasks: [],
        stages: [
          {
            id: "stage-foreign",
            user_id: OTHER_OFFICE_ID,
            case_id: "case-foreign",
            court: "محكمة خارجية",
            case_number: "999/2026",
            sessions: sessions.filter((s) => s.stage_id === "stage-foreign"),
          },
        ],
      },
    ],
  },
];

test("الحالة 1: تفعيل خيار تقييد المدير يقصر المهام والجلسات على الموكلة للمساعد ويمنع اختيار عرض الجميع", () => {
  const assistant = makeAssistantProfile({}, { only_assigned_tasks_and_sessions: true });
  const tasks = makeSampleTasks();
  const sessions = makeSampleSessions();

  const visibility = getTaskAndSessionVisibilityState({
    permissions: assistant.permissions,
    profile: assistant,
    requestedViewMode: "all",
  });

  assert.equal(visibility.isAssistant, true);
  assert.equal(visibility.isManagerRestricted, true);
  assert.equal(visibility.canChooseViewAll, false);
  assert.equal(visibility.effectiveViewMode, "assigned");

  const visibleTasks = filterAdminTasksForUser(
    tasks,
    assistant.permissions,
    assistant,
    "all",
    OWNER_ID,
  );
  assert.deepEqual(
    visibleTasks.map((t) => t.id),
    ["task-assigned-1"],
  );

  const visibleSessions = filterSessionsForUser(
    sessions,
    assistant.permissions,
    assistant,
    "all",
    OWNER_ID,
  );
  assert.deepEqual(
    visibleSessions.map((s) => s.id),
    ["sess-assigned-upcoming", "sess-assigned-postponed"],
  );
});

test("الحالة 2: إلغاء التقييد لمساعد بصلاحيات واسعة يتيح له خياري عرض الجميع وعرض الموكل إليه", () => {
  const assistant = makeAssistantProfile({}, { only_assigned_tasks_and_sessions: false });
  const tasks = makeSampleTasks();
  const sessions = makeSampleSessions();

  const visibility = getTaskAndSessionVisibilityState({
    permissions: assistant.permissions,
    profile: assistant,
    requestedViewMode: "all",
  });

  assert.equal(visibility.isManagerRestricted, false);
  assert.equal(visibility.hasBroadOfficeView, true);
  assert.equal(visibility.canChooseViewAll, true);
  assert.equal(visibility.canToggleAssignedFilter, true);
  assert.equal(visibility.effectiveViewMode, "all");

  const visibleTasks = filterAdminTasksForUser(
    tasks,
    assistant.permissions,
    assistant,
    "all",
    OWNER_ID,
  );
  assert.deepEqual(
    visibleTasks.map((t) => t.id),
    ["task-assigned-1", "task-unassigned-1", "task-all-1", "task-other-assistant"],
  );

  const visibleSessions = filterSessionsForUser(
    sessions,
    assistant.permissions,
    assistant,
    "all",
    OWNER_ID,
  );
  assert.deepEqual(
    visibleSessions.map((s) => s.id),
    [
      "sess-assigned-upcoming",
      "sess-assigned-postponed",
      "sess-other-assistant",
      "sess-all",
    ],
  );
});

test("الحالة 3: تبديل المساعد بين عرض الجميع والموكل إليه يغيّر النتائج دون تعديل البيانات الأصلية أو تجاوز الصلاحيات", () => {
  const assistant = makeAssistantProfile({}, { only_assigned_tasks_and_sessions: false });
  const tasks = makeSampleTasks();
  const sessions = makeSampleSessions();
  const originalAssignees = tasks.map((t) => t.assignee);
  const originalSessionAssignees = sessions.map((s) => s.assignee);

  const allTasks = filterAdminTasksForUser(
    tasks,
    assistant.permissions,
    assistant,
    "all",
    OWNER_ID,
  );
  const assignedTasks = filterAdminTasksForUser(
    tasks,
    assistant.permissions,
    assistant,
    "assigned",
    OWNER_ID,
  );
  const backToAllTasks = filterAdminTasksForUser(
    tasks,
    assistant.permissions,
    assistant,
    "all",
    OWNER_ID,
  );

  assert.equal(allTasks.length, 4);
  assert.equal(assignedTasks.length, 1);
  assert.equal(backToAllTasks.length, 4);
  assert.deepEqual(
    tasks.map((t) => t.assignee),
    originalAssignees,
  );

  const allSessions = filterSessionsForUser(
    sessions,
    assistant.permissions,
    assistant,
    "all",
    OWNER_ID,
  );
  const assignedSessions = filterSessionsForUser(
    sessions,
    assistant.permissions,
    assistant,
    "assigned",
    OWNER_ID,
  );
  assert.equal(allSessions.length, 4);
  assert.equal(assignedSessions.length, 2);
  assert.deepEqual(
    sessions.map((s) => s.assignee),
    originalSessionAssignees,
  );

  // إسناد مهمة أو جلسة مع إلغاء صلاحية الموكلين والقضايا لا يكشف تفاصيل الموكل أو القضية
  const limitedAssistant = makeAssistantProfile(
    {},
    {
      only_assigned_tasks_and_sessions: false,
      can_view_clients: false,
      can_view_cases: false,
      can_view_sessions: true,
      can_view_admin_tasks: true,
    },
  );
  const limitedVisibility = getTaskAndSessionVisibilityState({
    permissions: limitedAssistant.permissions,
    profile: limitedAssistant,
    requestedViewMode: "all",
  });
  assert.equal(limitedVisibility.hasBroadOfficeView, false);
  assert.equal(limitedVisibility.canChooseViewAll, true);

  const clients = makeSampleClients(sessions);
  const appData: AppData = {
    clients,
    admin_tasks: tasks,
    appointments: [],
    accounting_entries: [],
    invoices: [],
    assistants: [],
    documents: [],
    profiles: [makeOwnerProfile(), limitedAssistant],
    site_finances: [],
    audit_logs: [],
    voice_tasks: [],
    voice_task_recipients: [],
  };

  const sanitized = enforceVisibilityOnAppData(
    appData,
    limitedAssistant.permissions,
    limitedAssistant,
    "assigned",
    OWNER_ID,
  );
  assert.equal(sanitized.clients.length, 0);
  assert.equal(sanitized.admin_tasks.length, 1);
  assert.equal(sanitized.admin_tasks[0].case_id, undefined);
  assert.equal(sanitized.standalone_sessions?.length, 2);
  for (const s of sanitized.standalone_sessions || []) {
    assert.equal(s.client_id, undefined);
    assert.equal(s.case_id, undefined);
    assert.equal(s.case_subject, undefined);
    assert.equal(s.client_name, "موكل مقيد");
    assert.equal(s.opponent_name, "");
  }
});

test("الحالة 4: منع تجاوز التقييد أو العزل عبر الطلب المباشر أو معرف السجل أو مكاتب أخرى", () => {
  const restrictedAssistant = makeAssistantProfile(
    {},
    {
      only_assigned_tasks_and_sessions: true,
      can_view_clients: false,
      can_view_cases: false,
    },
  );
  const tasks = makeSampleTasks();
  const sessions = makeSampleSessions();

  // رفض مهمة غير مسندة للمساعد عند الطلب المباشر بالمعرف
  const unassignedTask = tasks.find((t) => t.id === "task-other-assistant")!;
  assert.equal(
    canAccessSpecificRecord({
      table: "admin_tasks",
      record: unassignedTask,
      permissions: restrictedAssistant.permissions,
      profile: restrictedAssistant,
      expectedOfficeOwnerId: OWNER_ID,
    }),
    false,
  );

  // رفض مهمة عامة "الجميع" عند فرض تقييد الموكل إليه فقط
  const groupTask = tasks.find((t) => t.id === "task-all-1")!;
  assert.equal(
    canAccessSpecificRecord({
      table: "admin_tasks",
      record: groupTask,
      permissions: restrictedAssistant.permissions,
      profile: restrictedAssistant,
      expectedOfficeOwnerId: OWNER_ID,
    }),
    false,
  );

  // رفض جلسة غير مسندة للمساعد
  const otherSession = sessions.find((s) => s.id === "sess-other-assistant")!;
  assert.equal(
    canAccessSpecificRecord({
      table: "sessions",
      record: otherSession,
      permissions: restrictedAssistant.permissions,
      profile: restrictedAssistant,
      expectedOfficeOwnerId: OWNER_ID,
    }),
    false,
  );

  // رفض سجل يخص مكتباً آخر حتى لو طابق اسم المساعد
  const foreignTask = tasks.find((t) => t.id === "task-foreign-office")!;
  const foreignSession = sessions.find((s) => s.id === "sess-foreign-office")!;
  assert.equal(
    canAccessSpecificRecord({
      table: "admin_tasks",
      record: foreignTask,
      permissions: restrictedAssistant.permissions,
      profile: restrictedAssistant,
      expectedOfficeOwnerId: OWNER_ID,
    }),
    false,
  );
  assert.equal(
    canAccessSpecificRecord({
      table: "sessions",
      record: foreignSession,
      permissions: restrictedAssistant.permissions,
      profile: restrictedAssistant,
      expectedOfficeOwnerId: OWNER_ID,
    }),
    false,
  );

  // رفض الوصول المباشر للموكل أو القضية أو المرحلة عند غياب الصلاحية
  assert.equal(
    canAccessSpecificRecord({
      table: "clients",
      record: { id: "client-1", user_id: OWNER_ID },
      permissions: restrictedAssistant.permissions,
      profile: restrictedAssistant,
      expectedOfficeOwnerId: OWNER_ID,
    }),
    false,
  );
  assert.equal(
    canAccessSpecificRecord({
      table: "cases",
      record: { id: "case-1", user_id: OWNER_ID },
      permissions: restrictedAssistant.permissions,
      profile: restrictedAssistant,
      expectedOfficeOwnerId: OWNER_ID,
    }),
    false,
  );
  assert.equal(
    canAccessSpecificRecord({
      table: "stages",
      record: { id: "stage-1", user_id: OWNER_ID },
      permissions: restrictedAssistant.permissions,
      profile: restrictedAssistant,
      expectedOfficeOwnerId: OWNER_ID,
    }),
    false,
  );
});

test("الحالة 5: تغيير المدير للصلاحية أثناء الجلسة يُطبَّق فوراً ويتجاهل التفضيل المحلي القديم", () => {
  const tasks = makeSampleTasks();
  const sessions = makeSampleSessions();
  const clients = makeSampleClients(sessions);

  // قبل التغيير: المساعد يرى الجميع وكان قد اختار وضع "all"
  const beforeProfile = makeAssistantProfile({}, { only_assigned_tasks_and_sessions: false });
  const staleSavedViewMode = "all" as const;

  const flatBefore = enforceVisibilityOnFlatData(
    {
      clients: clients.map(({ cases, ...c }) => c),
      cases: clients.flatMap((c) => c.cases.map(({ stages, ...cs }) => cs)),
      stages: clients.flatMap((c) => c.cases.flatMap((cs) => cs.stages.map(({ sessions: _s, ...st }) => st))),
      sessions,
      admin_tasks: tasks,
    },
    beforeProfile.permissions,
    beforeProfile,
    OWNER_ID,
  );
  assert.equal(flatBefore.admin_tasks?.length, 4);
  assert.equal(flatBefore.sessions?.length, 4);

  // المدير يفعّل التقييد ويسحب عرض الموكلين والقضايا أثناء عمل المساعد
  const updatedPermissions: Permissions = {
    ...beforeProfile.permissions!,
    only_assigned_tasks_and_sessions: true,
    can_view_clients: false,
    can_view_cases: false,
  };
  const updatedProfile: Profile = {
    ...beforeProfile,
    permissions: updatedPermissions,
  };

  // حتى مع وجود staleSavedViewMode = "all" في الواجهة، يُفرض وضع "assigned" فوراً
  const nextVisibility = getTaskAndSessionVisibilityState({
    permissions: updatedPermissions,
    profile: updatedProfile,
    requestedViewMode: staleSavedViewMode,
  });
  assert.equal(nextVisibility.isManagerRestricted, true);
  assert.equal(nextVisibility.effectiveViewMode, "assigned");
  assert.equal(nextVisibility.canChooseViewAll, false);

  const flatAfter = enforceVisibilityOnFlatData(
    flatBefore,
    updatedPermissions,
    updatedProfile,
    OWNER_ID,
  );
  assert.deepEqual(
    flatAfter.admin_tasks?.map((t) => t.id),
    ["task-assigned-1"],
  );
  assert.deepEqual(
    flatAfter.sessions?.map((s) => s.id),
    ["sess-assigned-upcoming", "sess-assigned-postponed"],
  );
  assert.equal(flatAfter.clients?.length, 0);
  assert.equal(flatAfter.cases?.length, 0);
  assert.equal(flatAfter.stages?.length, 0);

  // المدير الرئيسي لا يتأثر إطلاقاً حتى لو مررت له علامة تقييد بالخطأ
  const owner = makeOwnerProfile();
  const normalizedOwner = normalizePermissions(
    { only_assigned_tasks_and_sessions: true },
    owner,
  );
  assert.equal(normalizedOwner.only_assigned_tasks_and_sessions, false);
  assert.equal(normalizedOwner.can_view_clients, true);
});
