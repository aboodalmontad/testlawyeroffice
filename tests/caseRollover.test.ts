import test from "node:test";
import assert from "node:assert/strict";
import {
  get_initial_deleted_ids,
  type AppData,
  type StageRolloverRecord,
} from "../types";
import {
  buildRolloverPreviewItems,
  executeCaseRolloverInAppData,
  inferStageBaseYear,
  isStageRolledOverForYear,
  resolveSessionMetadataForStageDate,
} from "../utils/caseRolloverUtils";
import { postponeSessionInAppData } from "../utils/syncSessionUtils";
import { FULL_OWNER_PERMISSIONS } from "../utils/visibilityControl";
import {
  EMPTY_ASSISTANT_PERMISSIONS,
  type Profile,
} from "../types";
import {
  executeSmartSyncCycle,
  flattenAppDataForSync,
} from "../hooks/useSync";
import {
  CursorStorageAdapter,
  resetRuntimeTableCapabilities,
  SYNC_TABLE_CAPABILITIES,
} from "../utils/smartSync";

class MemoryCursorStorage implements CursorStorageAdapter {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

const buildSampleAppData = (): AppData => ({
  clients: [
    {
      id: "client-1",
      name: "شركة النور للتجارة",
      contact_info: "0991000111",
      user_id: "lawyer-1",
      updated_at: "2026-11-01T10:00:00.000Z",
      cases: [
        {
          id: "case-1",
          client_id: "client-1",
          subject: "دعوى تعويض عقد تجاري",
          client_name: "شركة النور للتجارة",
          opponent_name: "مؤسسة الأمل",
          fee_agreement: "5000000 ل.س",
          status: "active",
          user_id: "lawyer-1",
          updated_at: "2026-11-01T10:00:00.000Z",
          tasks: [
            {
              id: "ctask-1",
              task: "تجهيز المذكرة الختامية",
              due_date: "2026-12-20",
              completed: false,
              importance: "normal",
            },
          ],
          notes: [
            {
              id: "cnote-1",
              text: "ملاحظة هامة حول العقد",
              createdAt: "2026-11-05T09:00:00.000Z",
            },
          ],
          stages: [
            {
              id: "stage-1",
              case_id: "case-1",
              court: "محكمة البداية المدنية الثانية",
              case_number: "1250",
              base_year: 2026,
              first_session_date: "2026-06-15",
              decision_date: undefined,
              user_id: "lawyer-1",
              updated_at: "2026-12-10T10:00:00.000Z",
              sessions: [
                {
                  id: "sess-2026-1",
                  stage_id: "stage-1",
                  court: "محكمة البداية المدنية الثانية",
                  case_number: "1250",
                  case_year: 2026,
                  date: "2026-11-10",
                  client_name: "شركة النور للتجارة",
                  opponent_name: "مؤسسة الأمل",
                  postponement_reason: "تقديم البينات",
                  next_postponement_reason: "إبلاغ الشهود",
                  is_postponed: true,
                  next_session_date: "2026-12-15",
                  assignee: "أ. سامر",
                  user_id: "lawyer-1",
                  updated_at: "2026-11-10T10:00:00.000Z",
                },
                {
                  id: "sess-2026-2",
                  stage_id: "stage-1",
                  court: "محكمة البداية المدنية الثانية",
                  case_number: "1250",
                  case_year: 2026,
                  date: "2026-12-15",
                  client_name: "شركة النور للتجارة",
                  opponent_name: "مؤسسة الأمل",
                  postponement_reason: "إبلاغ الشهود",
                  next_postponement_reason: "لتبادل اللوائح في السنة الجديدة",
                  is_postponed: true,
                  next_session_date: "2027-01-20",
                  assignee: "أ. سامر",
                  user_id: "lawyer-1",
                  updated_at: "2026-12-15T10:00:00.000Z",
                },
                {
                  id: "sess-2027-1",
                  stage_id: "stage-1",
                  court: "محكمة البداية المدنية الثانية",
                  case_number: "1250",
                  case_year: 2026,
                  date: "2027-01-20",
                  client_name: "شركة النور للتجارة",
                  opponent_name: "مؤسسة الأمل",
                  postponement_reason: "لتبادل اللوائح في السنة الجديدة",
                  is_postponed: false,
                  assignee: "أ. سامر",
                  user_id: "lawyer-1",
                  updated_at: "2026-12-15T10:00:00.000Z",
                },
              ],
            },
            {
              id: "stage-2",
              case_id: "case-1",
              court: "محكمة الاستئناف المدنية",
              case_number: "410",
              base_year: 2026,
              first_session_date: "2026-09-10",
              user_id: "lawyer-1",
              updated_at: "2026-12-01T10:00:00.000Z",
              sessions: [
                {
                  id: "sess-st2-2027",
                  stage_id: "stage-2",
                  court: "محكمة الاستئناف المدنية",
                  case_number: "410",
                  case_year: 2026,
                  date: "2027-02-05",
                  client_name: "شركة النور للتجارة",
                  opponent_name: "مؤسسة الأمل",
                  postponement_reason: "جلسة استئناف",
                  is_postponed: false,
                  assignee: "أ. ليلى",
                  user_id: "lawyer-1",
                  updated_at: "2026-12-01T10:00:00.000Z",
                },
              ],
            },
          ],
        },
      ],
    },
    {
      id: "client-2",
      name: "السيد محمود خليل",
      contact_info: "0992000222",
      user_id: "lawyer-1",
      updated_at: "2026-11-05T10:00:00.000Z",
      cases: [
        {
          id: "case-2",
          client_id: "client-2",
          subject: "دعوى تثبيت ملكية",
          client_name: "السيد محمود خليل",
          opponent_name: "الورثة",
          fee_agreement: "3000000 ل.س",
          status: "active",
          user_id: "lawyer-1",
          updated_at: "2026-11-05T10:00:00.000Z",
          stages: [
            {
              id: "stage-3",
              case_id: "case-2",
              court: "محكمة الصلح المدني",
              case_number: "88",
              base_year: 2026,
              first_session_date: "2026-10-01",
              user_id: "lawyer-1",
              updated_at: "2026-12-05T10:00:00.000Z",
              sessions: [
                {
                  id: "sess-st3-2027",
                  stage_id: "stage-3",
                  court: "محكمة الصلح المدني",
                  case_number: "88",
                  case_year: 2026,
                  date: "2027-03-12",
                  client_name: "السيد محمود خليل",
                  opponent_name: "الورثة",
                  is_postponed: false,
                  assignee: "بدون تخصيص",
                  user_id: "lawyer-1",
                  updated_at: "2026-12-05T10:00:00.000Z",
                },
              ],
            },
          ],
        },
      ],
    },
  ],
  stage_rollovers: [],
  admin_tasks: [],
  appointments: [],
  accounting_entries: [
    {
      id: "acc-1",
      type: "income",
      amount: 1000000,
      date: "2026-11-02",
      description: "دفعة أولى",
      client_id: "client-1",
      case_id: "case-1",
      client_name: "شركة النور للتجارة",
      user_id: "lawyer-1",
    },
  ],
  invoices: [],
  assistants: ["بدون تخصيص", "أ. سامر", "أ. ليلى"],
  documents: [
    {
      id: "doc-1",
      case_id: "case-1",
      user_id: "lawyer-1",
      name: "عقد_التجارة.pdf",
      type: "application/pdf",
      size: 1024,
      added_at: "2026-11-02T10:00:00.000Z",
      storage_path: "lawyer-1/case-1/doc-1.pdf",
      local_state: "synced",
    },
  ],
  profiles: [],
  site_finances: [],
  audit_logs: [],
  voice_tasks: [],
  voice_task_recipients: [],
});

// Minimal faithful in-memory Supabase client for two-device sync tests
function createMockSyncSupabase(initialTables: Record<string, any[]>) {
  const db: Record<string, any[]> = {};
  for (const [k, rows] of Object.entries(initialTables)) {
    db[k] = rows.map((r) => ({ ...r }));
  }
  const tablesToEnsure = [
    ...Object.keys(SYNC_TABLE_CAPABILITIES),
    "sync_deletions",
    "profiles",
    "audit_logs",
  ];
  for (const t of tablesToEnsure) {
    if (!db[t]) db[t] = [];
  }

  const makeQuery = (table: string) => {
    const state = {
      op: "select" as "select" | "upsert" | "update" | "insert" | "delete",
      filters: [] as Array<(r: any) => boolean>,
      payload: null as any,
      rangeFrom: 0,
      rangeTo: Infinity,
      limitCount: Infinity,
      orderCols: [] as Array<{ col: string; ascending: boolean }>,
      singleRow: false,
    };

    const builder: any = {
      select(_cols = "*", opts?: { head?: boolean }) {
        if (opts?.head) {
          // probe query resolves in then()
        }
        return builder;
      },
      eq(col: string, val: any) {
        state.filters.push((r) => String(r?.[col]) === String(val));
        return builder;
      },
      neq(col: string, val: any) {
        state.filters.push((r) => String(r?.[col] ?? "") !== String(val));
        return builder;
      },
      not(col: string, op: string, val: any) {
        if (op === "is" && val === null) {
          state.filters.push((r) => r?.[col] !== null && r?.[col] !== undefined);
        }
        return builder;
      },
      in(col: string, vals: any[]) {
        const set = new Set((vals || []).map((v) => String(v)));
        state.filters.push((r) => set.has(String(r?.[col])));
        return builder;
      },
      or(expr: string) {
        state.filters.push((row) => {
          const parts = expr.split(",");
          return parts.some((p) => {
            const m = p.trim().match(/^([a-zA-Z0-9_]+)\.(gte|gt|eq)\.(.*)$/);
            if (!m) return false;
            const [, col, op, rawVal] = m;
            const rv = row?.[col];
            if (rv === null || rv === undefined) return false;
            const tVal = rawVal.replace(/^"|"$/g, "");
            if (op === "eq") return String(rv) === tVal;
            const rMs = new Date(rv).getTime();
            const tMs = new Date(tVal).getTime();
            if (op === "gt") return rMs > tMs;
            return rMs >= tMs;
          });
        });
        return builder;
      },
      gt(col: string, val: any) {
        state.filters.push((r) => {
          const rv = r?.[col];
          if (rv === null || rv === undefined) return false;
          if (typeof val === "number" || typeof rv === "number") {
            return Number(rv) > Number(val);
          }
          return new Date(rv).getTime() > new Date(val).getTime();
        });
        return builder;
      },
      gte(col: string, val: any) {
        state.filters.push((r) => {
          const rv = r?.[col];
          if (rv === null || rv === undefined) return false;
          return new Date(rv).getTime() >= new Date(val).getTime();
        });
        return builder;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        state.orderCols.push({ col, ascending: opts?.ascending !== false });
        return builder;
      },
      range(from: number, to: number) {
        state.rangeFrom = from;
        state.rangeTo = to;
        return builder;
      },
      limit(count: number) {
        state.limitCount = count;
        return builder;
      },
      maybeSingle() {
        state.singleRow = true;
        return builder;
      },
      upsert(rows: any[]) {
        state.op = "upsert";
        state.payload = rows || [];
        return builder;
      },
      update(patch: Record<string, any>) {
        state.op = "update";
        state.payload = patch || {};
        return builder;
      },
      insert(rows: any | any[]) {
        state.op = "insert";
        state.payload = Array.isArray(rows) ? rows : [rows];
        return builder;
      },
      delete() {
        state.op = "delete";
        return builder;
      },
      async then(resolve: (val: any) => void) {
        if (!db[table]) db[table] = [];
        if (state.op === "select") {
          let rows = db[table].filter((r) => state.filters.every((fn) => fn(r)));
          for (const { col, ascending } of [...state.orderCols].reverse()) {
            rows.sort((a, b) => {
              const av = a?.[col];
              const bv = b?.[col];
              if (av === bv) return 0;
              const cmp = String(av ?? "") < String(bv ?? "") ? -1 : 1;
              return ascending ? cmp : -cmp;
            });
          }
          if (Number.isFinite(state.rangeTo)) {
            rows = rows.slice(state.rangeFrom, state.rangeTo + 1);
          } else if (Number.isFinite(state.limitCount)) {
            rows = rows.slice(0, state.limitCount);
          }
          resolve({
            data: state.singleRow ? (rows[0] ?? null) : rows.map((r) => ({ ...r })),
            error: null,
          });
          return;
        }
        if (state.op === "upsert" || state.op === "insert") {
          const rows: any[] = [];
          const pk = table === "assistants" ? "name" : "id";
          for (const incoming of state.payload) {
            if (table === "stage_rollovers") {
              const conflict = db.stage_rollovers.find(
                (r) =>
                  r.stage_id === incoming.stage_id &&
                  Number(r.new_year) === Number(incoming.new_year) &&
                  r.id !== incoming.id,
              );
              if (conflict) {
                resolve({
                  data: null,
                  error: {
                    code: "23505",
                    message:
                      'duplicate key value violates unique constraint "uq_stage_rollovers_stage_year"',
                  },
                });
                return;
              }
            }
            const idx = db[table].findIndex((r) => r[pk] === incoming[pk]);
            if (idx >= 0) {
              db[table][idx] = { ...db[table][idx], ...incoming };
              rows.push({ ...db[table][idx] });
            } else {
              db[table].push({ ...incoming });
              rows.push({ ...incoming });
            }
          }
          resolve({ data: rows, error: null });
          return;
        }
        resolve({ data: [], error: null });
      },
    };
    return builder;
  };

  return {
    db,
    from: (table: string) => makeQuery(table),
    rpc: async () => ({ data: { success: true }, error: null }),
    auth: {
      getUser: async () => ({
        data: { user: { id: "lawyer-1", email: "lawyer@example.com" } },
      }),
      getSession: async () => ({
        data: {
          session: { user: { id: "lawyer-1", email: "lawyer@example.com" } },
        },
      }),
    },
  };
}

test("السيناريو 1: تدوير مرحلة واحدة (1250/2026 ← 1200/2027) يحدث المرحلة وجلسات 2027 فقط", () => {
  const initial = buildSampleAppData();
  const res = executeCaseRolloverInAppData({
    data: initial,
    items: [{ stageId: "stage-1", newCaseNumber: "1200" }],
    targetYear: 2027,
    permissions: FULL_OWNER_PERMISSIONS,
    effectiveUserId: "lawyer-1",
    userId: "lawyer-1",
  });

  assert.equal(res.success, true);
  assert.equal(res.error, null);

  const stage1 = res.nextData.clients[0].cases[0].stages[0];
  assert.equal(stage1.case_number, "1200");
  assert.equal(stage1.base_year, 2027);

  const s2026_1 = stage1.sessions.find((s) => s.id === "sess-2026-1")!;
  const s2026_2 = stage1.sessions.find((s) => s.id === "sess-2026-2")!;
  const s2027_1 = stage1.sessions.find((s) => s.id === "sess-2027-1")!;

  assert.equal(s2026_1.case_number, "1250");
  assert.equal(s2026_1.case_year, 2026);
  assert.equal(s2026_2.case_number, "1250");
  assert.equal(s2026_2.case_year, 2026);
  assert.equal(s2027_1.case_number, "1200");
  assert.equal(s2027_1.case_year, 2027);

  assert.equal(res.appliedRollovers.length, 1);
  assert.equal(res.appliedRollovers[0].old_case_number, "1250");
  assert.equal(res.appliedRollovers[0].new_case_number, "1200");
  assert.equal(res.appliedRollovers[0].old_year, 2026);
  assert.equal(res.appliedRollovers[0].new_year, 2027);
  assert.deepEqual(res.appliedRollovers[0].affected_session_ids, ["sess-2027-1"]);
  assert.equal(res.appliedRollovers[0].affected_session_count, 1);
});

test("السيناريو 2: دعوى تحتوي مرحلتين — تدوير المرحلة الأولى لا يمس المرحلة الثانية أو جلساتها", () => {
  const initial = buildSampleAppData();
  const res = executeCaseRolloverInAppData({
    data: initial,
    items: [{ stageId: "stage-1", newCaseNumber: "1200" }],
    targetYear: 2027,
    permissions: FULL_OWNER_PERMISSIONS,
    effectiveUserId: "lawyer-1",
    userId: "lawyer-1",
  });

  assert.equal(res.success, true);
  const stage2 = res.nextData.clients[0].cases[0].stages[1];
  assert.equal(stage2.case_number, "410");
  assert.equal(stage2.base_year, 2026);
  assert.equal(stage2.sessions[0].case_number, "410");
  assert.equal(stage2.sessions[0].case_year, 2026);
});

test("السيناريو 3: منع تكرار التدوير لنفس المرحلة ونفس السنة عبر السجل وقفل التنفيذ المتزامن", () => {
  const initial = buildSampleAppData();
  const locks = new Set<string>();

  const first = executeCaseRolloverInAppData({
    data: initial,
    items: [{ stageId: "stage-1", newCaseNumber: "1200" }],
    targetYear: 2027,
    permissions: FULL_OWNER_PERMISSIONS,
    effectiveUserId: "lawyer-1",
    userId: "lawyer-1",
    inFlightLocks: locks,
  });
  assert.equal(first.success, true);
  assert.equal(locks.size, 0);

  // محاولة تدوير ثانية لنفس المرحلة وسنة 2027
  const duplicate = executeCaseRolloverInAppData({
    data: first.nextData,
    items: [{ stageId: "stage-1", newCaseNumber: "1299" }],
    targetYear: 2027,
    permissions: FULL_OWNER_PERMISSIONS,
    effectiveUserId: "lawyer-1",
    userId: "lawyer-1",
    inFlightLocks: locks,
  });
  assert.equal(duplicate.success, false);
  assert.match(duplicate.error || "", /مسبقاً|2027/);

  // تحقق من قفل التنفيذ المتزامن (In-flight lock)
  locks.add("stage-3::2027");
  const blockedByLock = executeCaseRolloverInAppData({
    data: first.nextData,
    items: [{ stageId: "stage-3", newCaseNumber: "55" }],
    targetYear: 2027,
    permissions: FULL_OWNER_PERMISSIONS,
    effectiveUserId: "lawyer-1",
    userId: "lawyer-1",
    inFlightLocks: locks,
  });
  assert.equal(blockedByLock.success, false);
  assert.match(blockedByLock.error || "", /قيد التنفيذ/);
});

test("السيناريو 4: تدوير جماعي لعدة مراحل برقم أساس مستقل لكل مرحلة", () => {
  const initial = buildSampleAppData();
  const res = executeCaseRolloverInAppData({
    data: initial,
    items: [
      { stageId: "stage-1", newCaseNumber: "1200" },
      { stageId: "stage-2", newCaseNumber: "990" },
      { stageId: "stage-3", newCaseNumber: "315" },
    ],
    targetYear: 2027,
    permissions: FULL_OWNER_PERMISSIONS,
    effectiveUserId: "lawyer-1",
    userId: "lawyer-1",
  });

  assert.equal(res.success, true);
  assert.equal(res.appliedRollovers.length, 3);
  assert.equal(res.nextData.clients[0].cases[0].stages[0].case_number, "1200");
  assert.equal(res.nextData.clients[0].cases[0].stages[1].case_number, "990");
  assert.equal(res.nextData.clients[1].cases[0].stages[0].case_number, "315");

  assert.equal(
    res.nextData.clients[0].cases[0].stages[1].sessions[0].case_number,
    "990",
  );
  assert.equal(
    res.nextData.clients[1].cases[0].stages[0].sessions[0].case_number,
    "315",
  );
});

test("السيناريو 5: جلسات 2026 تحتفظ بالرقم 1250 بينما جلسة مرحلة إلى 2027 تأخذ 1200", () => {
  const initial = buildSampleAppData();
  const res = executeCaseRolloverInAppData({
    data: initial,
    items: [{ stageId: "stage-1", newCaseNumber: "1200" }],
    targetYear: 2027,
    permissions: FULL_OWNER_PERMISSIONS,
    effectiveUserId: "lawyer-1",
    userId: "lawyer-1",
  });

  assert.equal(res.success, true);
  const stage1 = res.nextData.clients[0].cases[0].stages[0];
  const yearsAndNumbers = stage1.sessions.map((s) => ({
    id: s.id,
    date: s.date,
    case_number: s.case_number,
    case_year: s.case_year,
  }));

  assert.deepEqual(yearsAndNumbers, [
    { id: "sess-2026-1", date: "2026-11-10", case_number: "1250", case_year: 2026 },
    { id: "sess-2026-2", date: "2026-12-15", case_number: "1250", case_year: 2026 },
    { id: "sess-2027-1", date: "2027-01-20", case_number: "1200", case_year: 2027 },
  ]);
});

test("السيناريو 6: ترحيل جلسة إلى تاريخ جديد في 2027 بعد التدوير يأخذ رقم الأساس 1200 وسنة 2027 تلقائياً", () => {
  const initial = buildSampleAppData();
  const rolled = executeCaseRolloverInAppData({
    data: initial,
    items: [{ stageId: "stage-1", newCaseNumber: "1200" }],
    targetYear: 2027,
    permissions: FULL_OWNER_PERMISSIONS,
    effectiveUserId: "lawyer-1",
    userId: "lawyer-1",
  });
  assert.equal(rolled.success, true);

  const postponeRes = postponeSessionInAppData({
    data: rolled.nextData,
    sessionId: "sess-2027-1",
    nextDate: "2027-05-18",
    reason: "للمرافعة والختام",
    permissions: FULL_OWNER_PERMISSIONS,
    effectiveUserId: "lawyer-1",
    userId: "lawyer-1",
  });

  assert.equal(postponeRes.postponed, true);
  const sessions = postponeRes.nextData.clients[0].cases[0].stages[0].sessions;
  const followUp = sessions[sessions.length - 1];
  assert.equal(followUp.date, "2027-05-18");
  assert.equal(followUp.case_number, "1200");
  assert.equal(followUp.case_year, 2027);
});

test("السيناريو 7: الترحيل إلى سنة 2028 المستقبلية لا يدور المرحلة تلقائياً لـ 2028 ويسمح لاحقاً بتدوير 2028", () => {
  const initial = buildSampleAppData();
  const rolled2027 = executeCaseRolloverInAppData({
    data: initial,
    items: [{ stageId: "stage-1", newCaseNumber: "1200" }],
    targetYear: 2027,
    permissions: FULL_OWNER_PERMISSIONS,
    effectiveUserId: "lawyer-1",
    userId: "lawyer-1",
  });
  assert.equal(rolled2027.success, true);

  // ترحيل جلسة من 2027 إلى 2028-01-25 قبل صدور رقم أساس 2028
  const postponedTo2028 = postponeSessionInAppData({
    data: rolled2027.nextData,
    sessionId: "sess-2027-1",
    nextDate: "2028-01-25",
    reason: "تأجيل للعام القادم",
    permissions: FULL_OWNER_PERMISSIONS,
    effectiveUserId: "lawyer-1",
    userId: "lawyer-1",
  });
  assert.equal(postponedTo2028.postponed, true);

  const stageAfterPostpone = postponedTo2028.nextData.clients[0].cases[0].stages[0];
  // المرحلة ما زالت تحمل أساس 2027 ولم تترقَّ إلى 2028
  assert.equal(stageAfterPostpone.base_year, 2027);
  assert.equal(stageAfterPostpone.case_number, "1200");
  assert.equal(
    isStageRolledOverForYear(
      stageAfterPostpone,
      2028,
      postponedTo2028.nextData.stage_rollovers || [],
    ),
    false,
  );
  const sess2028 = stageAfterPostpone.sessions.find((s) => s.date === "2028-01-25")!;
  assert.equal(sess2028.case_number, "1200");
  assert.equal(sess2028.case_year, 2027);

  // لاحقاً عند دخول 2028 ينجح تدوير 2027 -> 2028 وتحديث جلسة 2028 دون المساس بجلسات 2026 و 2027
  const rolled2028 = executeCaseRolloverInAppData({
    data: postponedTo2028.nextData,
    items: [{ stageId: "stage-1", newCaseNumber: "1300" }],
    targetYear: 2028,
    permissions: FULL_OWNER_PERMISSIONS,
    effectiveUserId: "lawyer-1",
    userId: "lawyer-1",
  });
  assert.equal(rolled2028.success, true);

  const finalStage = rolled2028.nextData.clients[0].cases[0].stages[0];
  assert.equal(finalStage.case_number, "1300");
  assert.equal(finalStage.base_year, 2028);
  assert.equal(finalStage.sessions.find((s) => s.id === "sess-2026-1")!.case_number, "1250");
  assert.equal(finalStage.sessions.find((s) => s.id === "sess-2027-1")!.case_number, "1200");
  assert.equal(finalStage.sessions.find((s) => s.date === "2028-01-25")!.case_number, "1300");
  assert.equal(finalStage.sessions.find((s) => s.date === "2028-01-25")!.case_year, 2028);
});

test("السيناريو 8: سنة أساس قديمة غير واضحة أو متعارضة تمنع التخمين الصامت وتتطلب تحديداً يدوياً", () => {
  const data = buildSampleAppData();
  const ambiguousStage = data.clients[0].cases[0].stages[0];
  // إزالة base_year وتلويث الجلسات بسنوات متعارضة (2024 و 2025) بدون case_year صريح
  delete ambiguousStage.base_year;
  delete ambiguousStage.first_session_date;
  ambiguousStage.sessions = [
    {
      ...ambiguousStage.sessions[0],
      id: "s-2024",
      date: "2024-05-10",
      case_year: undefined,
    },
    {
      ...ambiguousStage.sessions[1],
      id: "s-2025",
      date: "2025-09-12",
      case_year: undefined,
    },
  ];

  const inf = inferStageBaseYear(ambiguousStage, [], 2027);
  assert.equal(inf.isAmbiguous, true);
  assert.equal(inf.year, null);
  assert.deepEqual(inf.candidateYears, [2024, 2025]);

  // بدون تحديد oldYear يفشل ولا يخمن صامتاً
  const blocked = executeCaseRolloverInAppData({
    data,
    items: [{ stageId: "stage-1", newCaseNumber: "1200" }],
    targetYear: 2027,
    permissions: FULL_OWNER_PERMISSIONS,
    effectiveUserId: "lawyer-1",
    userId: "lawyer-1",
  });
  assert.equal(blocked.success, false);
  assert.match(blocked.error || "", /غير محددة|يدوياً/);

  // بعد تحديد السنة القديمة يدوياً ينجح التنفيذ
  const resolved = executeCaseRolloverInAppData({
    data,
    items: [{ stageId: "stage-1", newCaseNumber: "1200", oldYear: 2025 }],
    targetYear: 2027,
    permissions: FULL_OWNER_PERMISSIONS,
    effectiveUserId: "lawyer-1",
    userId: "lawyer-1",
  });
  assert.equal(resolved.success, true);
  assert.equal(resolved.appliedRollovers[0].old_year, 2025);
});

test("السيناريو 9: الحفاظ الكامل على الحقول غير المرتبطة برقم الأساس + التحقق من صلاحية can_rollover_cases", () => {
  const initial = buildSampleAppData();
  const assistantProfile: Partial<Profile> = {
    id: "assistant-1",
    lawyer_id: "lawyer-1",
    role: "user",
    is_approved: true,
    is_active: true,
  };
  const denied = executeCaseRolloverInAppData({
    data: initial,
    items: [{ stageId: "stage-1", newCaseNumber: "1200" }],
    targetYear: 2027,
    permissions: {
      ...EMPTY_ASSISTANT_PERMISSIONS,
      office_approved: true,
      can_view_clients: true,
      can_view_cases: true,
      can_rollover_cases: false,
    },
    profile: assistantProfile,
    effectiveUserId: "lawyer-1",
    userId: "assistant-1",
  });
  assert.equal(denied.success, false);
  assert.match(denied.error || "", /صلاحية/);

  const res = executeCaseRolloverInAppData({
    data: initial,
    items: [{ stageId: "stage-1", newCaseNumber: "1200" }],
    targetYear: 2027,
    permissions: {
      ...EMPTY_ASSISTANT_PERMISSIONS,
      office_approved: true,
      can_view_clients: true,
      can_view_cases: true,
      can_rollover_cases: true,
    },
    profile: { ...assistantProfile, full_name: "المساعد أحمد" },
    effectiveUserId: "lawyer-1",
    userId: "assistant-1",
  });
  assert.equal(res.success, true);
  assert.equal(res.appliedRollovers[0].performed_by_name, "المساعد أحمد");

  // الحفاظ على المحكمة، المكلفين، التواريخ، أسباب التأجيل، المحاسبة، الوثائق، المهام، الملاحظات
  const nextCase = res.nextData.clients[0].cases[0];
  const nextStage = nextCase.stages[0];
  assert.equal(nextStage.court, "محكمة البداية المدنية الثانية");
  assert.equal(nextStage.sessions[0].date, "2026-11-10");
  assert.equal(nextStage.sessions[0].postponement_reason, "تقديم البينات");
  assert.equal(nextStage.sessions[0].assignee, "أ. سامر");
  assert.equal(nextStage.sessions[2].date, "2027-01-20");
  assert.equal(nextStage.sessions[2].postponement_reason, "لتبادل اللوائح في السنة الجديدة");
  assert.equal(nextStage.sessions[2].assignee, "أ. سامر");
  assert.deepEqual(res.nextData.accounting_entries, initial.accounting_entries);
  assert.deepEqual(res.nextData.documents, initial.documents);
  assert.deepEqual(nextCase.tasks, initial.clients[0].cases[0].tasks);
  assert.deepEqual(nextCase.notes, initial.clients[0].cases[0].notes);
});

test("السيناريو 10: التدوير أوفلاين ثم المزامنة للسحابة وجهاز ثانٍ + منع التكرار بعد المزامنة", async () => {
  resetRuntimeTableCapabilities();
  const baseData = buildSampleAppData();
  const flatInitial = flattenAppDataForSync(baseData, "lawyer-1");

  const mockSupabase = createMockSyncSupabase({
    profiles: [
      {
        id: "lawyer-1",
        full_name: "الأستاذ المحامي",
        role: "user",
        lawyer_id: null,
        is_approved: true,
        is_active: true,
        updated_at: "2026-12-01T00:00:00.000Z",
      },
    ],
    clients: flatInitial.clients,
    cases: flatInitial.cases,
    stages: flatInitial.stages,
    sessions: flatInitial.sessions,
    stage_rollovers: [],
    accounting_entries: flatInitial.accounting_entries,
    case_documents: flatInitial.case_documents,
    assistants: flatInitial.assistants,
  });

  // الجهاز 1: يقوم بالتدوير أوفلاين
  const offlineRollover = executeCaseRolloverInAppData({
    data: baseData,
    items: [{ stageId: "stage-1", newCaseNumber: "1200" }],
    targetYear: 2027,
    permissions: FULL_OWNER_PERMISSIONS,
    effectiveUserId: "lawyer-1",
    userId: "lawyer-1",
  });
  assert.equal(offlineRollover.success, true);

  let device1Data = offlineRollover.nextData;
  const cursorStorage1 = new MemoryCursorStorage();

  await executeSmartSyncCycle(
    {
      user: { id: "lawyer-1", email: "lawyer@example.com" } as any,
      effectiveUserId: "lawyer-1",
      localData: device1Data,
      deletedIds: get_initial_deleted_ids(),
      dirtyRecordsByTable: {
        stages: offlineRollover.dirtyStageIds,
        sessions: offlineRollover.dirtySessionIds,
        stage_rollovers: offlineRollover.dirtyRolloverIds,
      },
      cursorStorage: cursorStorage1,
      supabaseClient: mockSupabase,
      skipFileUploadsAndDb: true,
      onDataSynced: (synced) => {
        device1Data = synced;
      },
      onDeletionsSynced: () => {},
    },
    { direction: "bidirectional" },
  );

  // التحقق من وصول البيانات إلى السحابة
  assert.equal(mockSupabase.db.stage_rollovers.length, 1);
  assert.equal(mockSupabase.db.stage_rollovers[0].new_case_number, "1200");
  assert.equal(mockSupabase.db.stage_rollovers[0].new_year, 2027);
  const remoteStage = mockSupabase.db.stages.find((s) => s.id === "stage-1");
  assert.equal(remoteStage.case_number, "1200");
  assert.equal(remoteStage.base_year, 2027);

  // الجهاز 2: يبدأ بدون التدوير (نسخة قديمة فارغة أو قبل التدوير) ويسحب من السحابة
  let device2Data: AppData = {
    clients: [],
    stage_rollovers: [],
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
  };
  const cursorStorage2 = new MemoryCursorStorage();

  await executeSmartSyncCycle(
    {
      user: { id: "lawyer-1", email: "lawyer@example.com" } as any,
      effectiveUserId: "lawyer-1",
      localData: device2Data,
      deletedIds: get_initial_deleted_ids(),
      cursorStorage: cursorStorage2,
      supabaseClient: mockSupabase,
      skipFileUploadsAndDb: true,
      onDataSynced: (synced) => {
        device2Data = synced;
      },
      onDeletionsSynced: () => {},
    },
    { direction: "bidirectional" },
  );

  const dev2Stage = device2Data.clients
    .flatMap((c) => c.cases)
    .flatMap((cs) => cs.stages)
    .find((s) => s.id === "stage-1")!;
  assert.ok(dev2Stage);
  assert.equal(dev2Stage.case_number, "1200");
  assert.equal(dev2Stage.base_year, 2027);
  assert.equal(dev2Stage.sessions.find((s) => s.id === "sess-2026-1")!.case_number, "1250");
  assert.equal(dev2Stage.sessions.find((s) => s.id === "sess-2027-1")!.case_number, "1200");
  assert.equal(dev2Stage.sessions.find((s) => s.id === "sess-2027-1")!.case_year, 2027);
  assert.equal((device2Data.stage_rollovers || []).length, 1);

  const previewDev2 = buildRolloverPreviewItems({
    clients: device2Data.clients,
    rollovers: device2Data.stage_rollovers || [],
    targetYear: 2027,
    stageIdFilter: "stage-1",
  });
  assert.equal(previewDev2[0].alreadyRolledOver, true);

  // التحقق من عدم إمكانية تكرار التدوير على الجهاز الثاني بعد المزامنة
  const retryOnDev2 = executeCaseRolloverInAppData({
    data: device2Data,
    items: [{ stageId: "stage-1", newCaseNumber: "1999" }],
    targetYear: 2027,
    permissions: FULL_OWNER_PERMISSIONS,
    effectiveUserId: "lawyer-1",
    userId: "lawyer-1",
  });
  assert.equal(retryOnDev2.success, false);

  // اختبار فض تعارض إذا قام جهاز ثالث بتدوير نفس المرحلة أوفلاين قبل المزامنة
  let device3Data = buildSampleAppData();
  const offlineDev3 = executeCaseRolloverInAppData({
    data: device3Data,
    items: [{ stageId: "stage-1", newCaseNumber: "9999" }],
    targetYear: 2027,
    permissions: FULL_OWNER_PERMISSIONS,
    effectiveUserId: "lawyer-1",
    userId: "lawyer-1",
  });
  assert.equal(offlineDev3.success, true);
  device3Data = offlineDev3.nextData;
  const cursorStorage3 = new MemoryCursorStorage();

  await executeSmartSyncCycle(
    {
      user: { id: "lawyer-1", email: "lawyer@example.com" } as any,
      effectiveUserId: "lawyer-1",
      localData: device3Data,
      deletedIds: get_initial_deleted_ids(),
      dirtyRecordsByTable: {
        stages: offlineDev3.dirtyStageIds,
        sessions: offlineDev3.dirtySessionIds,
        stage_rollovers: offlineDev3.dirtyRolloverIds,
      },
      cursorStorage: cursorStorage3,
      supabaseClient: mockSupabase,
      skipFileUploadsAndDb: true,
      onDataSynced: (synced) => {
        device3Data = synced;
      },
      onDeletionsSynced: () => {},
    },
    { direction: "bidirectional" },
  );

  // السحابة تحتفظ بسجل تدوير واحد فقط (1200) ويتوافق الجهاز الثالث معه دون مضاعفة
  assert.equal(mockSupabase.db.stage_rollovers.length, 1);
  assert.equal(mockSupabase.db.stage_rollovers[0].new_case_number, "1200");
  assert.equal((device3Data.stage_rollovers || []).length, 1);
  const dev3Stage = device3Data.clients
    .flatMap((c) => c.cases)
    .flatMap((cs) => cs.stages)
    .find((s) => s.id === "stage-1")!;
  assert.ok(dev3Stage);
  assert.equal(dev3Stage.case_number, "1200");
  assert.equal(
    dev3Stage.sessions.find((s) => s.id === "sess-2027-1")!.case_number,
    "1200",
  );
});

test("resolveSessionMetadataForStageDate يحترم السنوات التاريخية والمستقبلية بدقة", () => {
  const stage = buildSampleAppData().clients[0].cases[0].stages[0];
  const rollover: StageRolloverRecord = {
    id: "roll-1",
    client_id: "client-1",
    case_id: "case-1",
    stage_id: "stage-1",
    old_case_number: "1250",
    new_case_number: "1200",
    old_year: 2026,
    new_year: 2027,
    rolled_over_at: "2027-01-02T08:00:00.000Z",
    affected_session_ids: ["sess-2027-1"],
    affected_session_count: 1,
  };
  const rolledStage = { ...stage, case_number: "1200", base_year: 2027 };

  assert.deepEqual(
    resolveSessionMetadataForStageDate({
      stage: rolledStage,
      sessionDate: "2026-12-20",
      rollovers: [rollover],
    }),
    { case_number: "1250", case_year: 2026 },
  );
  assert.deepEqual(
    resolveSessionMetadataForStageDate({
      stage: rolledStage,
      sessionDate: "2027-04-10",
      rollovers: [rollover],
    }),
    { case_number: "1200", case_year: 2027 },
  );
  assert.deepEqual(
    resolveSessionMetadataForStageDate({
      stage: rolledStage,
      sessionDate: "2028-02-15",
      rollovers: [rollover],
    }),
    { case_number: "1200", case_year: 2027 },
  );
});
