import test from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_ASSISTANT_PERMISSIONS,
  get_initial_deleted_ids,
  type AppData,
  type Session,
} from "../types";
import {
  createSyncRunTracker,
  diffFlatTableForSync,
  postponeSessionInAppData,
  reconcileMidSyncAppData,
} from "../utils/syncSessionUtils";
import { FULL_OWNER_PERMISSIONS } from "../utils/visibilityControl";

const makeBaseAppData = (sessionOverrides: Partial<Session>[] = []): AppData => ({
  clients: [
    {
      id: "client-1",
      name: "موكل تجريبي",
      contact_info: "0999000111",
      user_id: "lawyer-1",
      updated_at: "2026-12-10T09:00:00.000Z",
      cases: [
        {
          id: "case-1",
          client_id: "client-1",
          subject: "دعوى تجريبية",
          client_name: "موكل تجريبي",
          opponent_name: "خصم تجريبي",
          fee_agreement: "",
          status: "active",
          user_id: "lawyer-1",
          updated_at: "2026-12-10T09:00:00.000Z",
          stages: [
            {
              id: "stage-1",
              case_id: "case-1",
              court: "البداية المدنية",
              case_number: "100/2026",
              user_id: "lawyer-1",
              updated_at: "2026-12-10T09:00:00.000Z",
              sessions: [
                {
                  id: "session-1",
                  stage_id: "stage-1",
                  court: "البداية المدنية",
                  case_number: "100/2026",
                  date: "2026-12-10",
                  client_name: "موكل تجريبي",
                  opponent_name: "خصم تجريبي",
                  is_postponed: false,
                  user_id: "lawyer-1",
                  updated_at: "2026-12-10T09:00:00.000Z",
                  ...(sessionOverrides[0] || {}),
                },
                ...(sessionOverrides.slice(1).map((ov, idx) => ({
                  id: `session-${idx + 2}`,
                  stage_id: "stage-1",
                  court: "البداية المدنية",
                  case_number: "100/2026",
                  date: "2026-12-11",
                  client_name: "موكل تجريبي",
                  opponent_name: "خصم تجريبي",
                  is_postponed: false,
                  user_id: "lawyer-1",
                  updated_at: "2026-12-10T09:00:00.000Z",
                  ...ov,
                })) as Session[]),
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
  assistants: ["بدون تخصيص"],
  documents: [],
  profiles: [],
  site_finances: [],
  audit_logs: [],
  voice_tasks: [],
  voice_task_recipients: [],
});

test("ترحيل جلسة إلى يوم عطلة أو نهاية أسبوع بعد التأكيد ينفذ فعلياً ولا يتم إلغاؤه صمتاً", () => {
  const initial = makeBaseAppData();
  // 2026-12-18 هو يوم جمعة (نهاية أسبوع)، و 2026-12-25 عيد ميلاد (عطلة رسمية)
  const fridayRes = postponeSessionInAppData({
    data: initial,
    sessionId: "session-1",
    nextDate: "2026-12-18",
    reason: "للمرافعة",
    permissions: FULL_OWNER_PERMISSIONS,
    effectiveUserId: "lawyer-1",
    userId: "lawyer-1",
  });

  assert.equal(fridayRes.postponed, true);
  assert.equal(fridayRes.error, null);
  const sessions = fridayRes.nextData.clients[0].cases[0].stages[0].sessions;
  assert.equal(sessions.length, 2);
  assert.equal(sessions[0].is_postponed, true);
  assert.equal(sessions[0].next_session_date, "2026-12-18");
  assert.equal(sessions[0].next_postponement_reason, "للمرافعة");
  assert.equal(sessions[1].is_postponed, false);
  assert.equal(sessions[1].date, "2026-12-18");
  assert.equal(sessions[1].postponement_reason, "للمرافعة");

  // تجربة الترحيل يوم عطلة رسمية (25 كانون الأول)
  const holidayBase = makeBaseAppData();
  const holidayRes = postponeSessionInAppData({
    data: holidayBase,
    sessionId: "session-1",
    nextDate: "2026-12-25",
    reason: "تبليغ",
    permissions: FULL_OWNER_PERMISSIONS,
    effectiveUserId: "lawyer-1",
    userId: "lawyer-1",
  });
  assert.equal(holidayRes.postponed, true);
  assert.equal(holidayRes.nextData.clients[0].cases[0].stages[0].sessions[0].is_postponed, true);
});

test("الطابع الزمني المتصاعد يمنع انزياح ساعة الجهاز من إرجاع الجلسة المرحلة إلى غير مرحلة أثناء المزامنة", () => {
  // نفترض أن الخادم سجّل updated_at في المستقبل (انزياح ساعة 60 ثانية للأمام مقارنة بساعة الجهاز)
  const futureServerTime = new Date(Date.now() + 60_000).toISOString();
  const initial = makeBaseAppData([{ updated_at: futureServerTime }]);

  const res = postponeSessionInAppData({
    data: initial,
    sessionId: "session-1",
    nextDate: "2026-12-22",
    reason: "جواب",
    permissions: FULL_OWNER_PERMISSIONS,
    effectiveUserId: "lawyer-1",
    userId: "lawyer-1",
  });

  assert.equal(res.postponed, true);
  const localPostponed = res.nextData.clients[0].cases[0].stages[0].sessions[0];
  const localFollowUp = res.nextData.clients[0].cases[0].stages[0].sessions[1];

  const remoteStaleSession = {
    ...initial.clients[0].cases[0].stages[0].sessions[0],
    is_postponed: false,
    updated_at: futureServerTime,
  };

  const diff = diffFlatTableForSync({
    key: "sessions",
    localItems: [localPostponed, localFollowUp],
    remoteItems: [remoteStaleSession],
    remoteDeletionIdsSet: new Set(),
  });

  // يجب رفع الجلسة المرحلة والجلسة الجديدة، وألا يعود أي منهما غير مرحل
  assert.equal(diff.itemsToUpsert.length, 2);
  const mergedOriginal = diff.mergedItems.find((s) => s.id === "session-1");
  assert.equal(mergedOriginal?.is_postponed, true);
  assert.equal(mergedOriginal?.next_session_date, "2026-12-22");
});

test("إزالة فجوة الـ 1000ms في المزامنة: تعديل الجلسة خلال أجزاء من الثانية من المزامنة السابقة يرفعها للسحابة ولا يُتجاهل", () => {
  const remoteTime = "2026-12-14T10:00:00.000Z";
  const localTimePlus200ms = "2026-12-14T10:00:00.200Z";

  const localSession: Session = {
    id: "session-fast",
    stage_id: "stage-1",
    court: "الصلح",
    case_number: "55",
    date: "2026-12-10",
    client_name: "أ",
    opponent_name: "ب",
    is_postponed: true,
    next_session_date: "2026-12-21",
    next_postponement_reason: "تدقيق",
    updated_at: localTimePlus200ms,
  };

  const remoteSession: Session = {
    ...localSession,
    is_postponed: false,
    next_session_date: undefined,
    next_postponement_reason: undefined,
    updated_at: remoteTime,
  };

  const diff = diffFlatTableForSync({
    key: "sessions",
    localItems: [localSession],
    remoteItems: [remoteSession],
    remoteDeletionIdsSet: new Set(),
  });

  assert.equal(diff.itemsToUpsert.length, 1);
  assert.equal(diff.itemsToUpsert[0].is_postponed, true);
  assert.equal(diff.mergedItems[0].is_postponed, true);
});

test("المزامنة الجارية لا تطمس ترحيل جلسة ثانية تم ترحيلها أثناء رفع الجلسة الأولى", () => {
  const initial = makeBaseAppData([{ id: "session-1" }, { id: "session-2" }]);

  // المستخدم يرحل الجلسة 1 فتبدأ المزامنة
  const afterS1 = postponeSessionInAppData({
    data: initial,
    sessionId: "session-1",
    nextDate: "2026-12-20",
    reason: "سبب 1",
    permissions: FULL_OWNER_PERMISSIONS,
    effectiveUserId: "lawyer-1",
    userId: "lawyer-1",
  }).nextData;

  // أثناء انشغال الشبكة في رفع الجلسة 1، يرحل المستخدم الجلسة 2 محلياً
  const afterS2 = postponeSessionInAppData({
    data: afterS1,
    sessionId: "session-2",
    nextDate: "2026-12-23",
    reason: "سبب 2",
    permissions: FULL_OWNER_PERMISSIONS,
    effectiveUserId: "lawyer-1",
    userId: "lawyer-1",
  }).nextData;

  // انتهت المزامنة القديمة وأنتجت لقطة قديمة تحتوي فقط على ترحيل الجلسة 1
  const reconciled = reconcileMidSyncAppData(
    afterS1,
    afterS2,
    get_initial_deleted_ids(),
  );

  const sessions = reconciled.clients[0].cases[0].stages[0].sessions;
  const s1 = sessions.find((s) => s.id === "session-1");
  const s2 = sessions.find((s) => s.id === "session-2");

  assert.equal(s1?.is_postponed, true);
  assert.equal(s2?.is_postponed, true);
  assert.equal(s2?.next_session_date, "2026-12-23");
  assert.equal(sessions.length, 4); // جلستان مرحلتان + جلستان قادمتان
});

test("ترحيل جلسة مستقلة لمساعد مقيّد الصلاحيات يحافظ على الجلسة بدون إخفائها", () => {
  const assistantData: AppData = {
    ...makeBaseAppData(),
    clients: [],
    standalone_sessions: [
      {
        id: "standalone-s1",
        stage_id: "hidden-stage-1",
        court: "الجزائية",
        case_number: "900",
        date: "2026-12-10",
        client_name: "موكل",
        opponent_name: "خصم",
        assignee: "سامي المساعد",
        is_postponed: false,
        user_id: "lawyer-1",
        updated_at: "2026-12-10T10:00:00.000Z",
      },
    ],
  };

  const assistantPerms = {
    ...EMPTY_ASSISTANT_PERMISSIONS,
    office_approved: true,
    can_view_sessions: true,
    can_postpone_session: true,
    only_assigned_tasks_and_sessions: true,
  };

  const assistantProfile = {
    id: "assistant-1",
    full_name: "سامي المساعد",
    mobile_number: "0999000222",
    is_approved: true,
    is_active: true,
    subscription_start_date: null,
    subscription_end_date: null,
    role: "user" as const,
    lawyer_id: "lawyer-1",
    permissions: assistantPerms,
  };

  const res = postponeSessionInAppData({
    data: assistantData,
    sessionId: "standalone-s1",
    nextDate: "2026-12-24",
    reason: "حضور شاهد",
    permissions: assistantPerms,
    profile: assistantProfile,
    effectiveUserId: "lawyer-1",
    userId: "assistant-1",
  });

  assert.equal(res.postponed, true);
  assert.equal(res.nextData.standalone_sessions?.length, 2);
  assert.equal(res.nextData.standalone_sessions?.[0].is_postponed, true);
  assert.equal(res.nextData.standalone_sessions?.[0].next_session_date, "2026-12-24");
  assert.equal(res.nextData.standalone_sessions?.[1].is_postponed, false);
  assert.equal(res.nextData.standalone_sessions?.[1].date, "2026-12-24");
});

test("createSyncRunTracker cancels in-flight run immediately and isolates subsequent runs", () => {
  const tracker = createSyncRunTracker();

  const firstRun = tracker.beginRun();
  assert.ok(firstRun !== null);
  assert.equal(tracker.isRunning(), true);
  assert.equal(tracker.isActiveRun(firstRun!), true);

  // Concurrent run is rejected while active
  assert.equal(tracker.beginRun(), null);

  // User clicks stop/cancel sync
  tracker.cancelAll();
  assert.equal(tracker.isRunning(), false);
  assert.equal(tracker.isActiveRun(firstRun!), false);

  // User starts a second sync while first run's async cleanup finishes later
  const secondRun = tracker.beginRun();
  assert.ok(secondRun !== null);
  assert.notEqual(secondRun, firstRun);
  assert.equal(tracker.isRunning(), true);
  assert.equal(tracker.isActiveRun(secondRun!), true);

  // Late finally block of firstRun must not stop secondRun
  tracker.finishRun(firstRun!);
  assert.equal(tracker.isRunning(), true);
  assert.equal(tracker.isActiveRun(secondRun!), true);

  tracker.finishRun(secondRun!);
  assert.equal(tracker.isRunning(), false);
});

