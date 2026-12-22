import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  assertPlatformAdmin,
  buildConsentCountsByVersion,
  buildDefaultLegalBundle,
  compareVersionNumbers,
  fetchAllLegalConsentsForAdmin,
  fetchLegalDocuments,
  fetchUserLegalConsents,
  getPendingLegalConsents,
  isPlatformAdminProfile,
  isValidVersionNumber,
  LEGAL_CONSENT_AUDIT_ENTITY,
  LEGAL_POLICY_AUDIT_ENTITY,
  parseLegalTextBlocks,
  publishLegalVersion,
  recordUserLegalConsents,
  resetLegalStorageCapabilityCache,
  saveLegalVersionDraft,
  suggestNextVersion,
  toggleLegalDocumentEnabled,
} from "../utils/legalDocuments.ts";

interface MockStore {
  system_settings: Map<string, { key: string; value: string; updated_at: string }>;
  audit_logs: any[];
}

function createMockSupabase(initial?: Partial<MockStore>) {
  const store: MockStore = {
    system_settings: initial?.system_settings ? new Map(initial.system_settings) : new Map(),
    audit_logs: initial?.audit_logs ? [...initial.audit_logs] : [],
  };
  let nextId = 1;

  const client = {
    from(table: string) {
      if (table === "legal_documents" || table === "legal_document_versions" || table === "user_legal_consents") {
        return {
          select() {
            return {
              limit: async () => ({
                data: null,
                error: { code: "42P01", message: `relation "${table}" does not exist` },
              }),
            };
          },
        };
      }

      if (table === "system_settings") {
        return {
          select() {
            return {
              in: async (_col: string, keys: string[]) => ({
                data: keys
                  .map((k) => store.system_settings.get(k))
                  .filter(Boolean),
                error: null,
              }),
            };
          },
          upsert: async (rows: any[]) => {
            for (const row of rows) {
              store.system_settings.set(row.key, {
                key: row.key,
                value: row.value,
                updated_at: row.updated_at || new Date().toISOString(),
              });
            }
            return { error: null };
          },
        };
      }

      if (table === "audit_logs") {
        return {
          insert: async (rows: any[]) => {
            for (const row of rows) {
              store.audit_logs.push({
                id: `log-${nextId++}`,
                created_at: new Date().toISOString(),
                ...row,
              });
            }
            return { error: null };
          },
          select() {
            const filters: Array<{ col: string; val: any }> = [];
            let maxLimit = Infinity;
            let sortDesc = false;

            const builder: any = {
              eq(col: string, val: any) {
                filters.push({ col, val });
                return builder;
              },
              order(_col: string, opts?: { ascending?: boolean }) {
                sortDesc = opts?.ascending === false;
                return builder;
              },
              limit(n: number) {
                maxLimit = n;
                return builder;
              },
              then(resolve: any) {
                let rows = store.audit_logs.filter((r) =>
                  filters.every((f) => r[f.col] === f.val),
                );
                if (sortDesc) {
                  rows = [...rows].reverse();
                }
                rows = rows.slice(0, maxLimit);
                return resolve({ data: rows, error: null });
              },
            };
            return builder;
          },
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    },
  };

  return { client, store };
}

const adminProfile = {
  id: "admin-1",
  full_name: "مدير المنصة",
  role: "admin" as const,
  lawyer_id: null,
  is_active: true,
};

const lawyerProfile = {
  id: "lawyer-1",
  full_name: "المحامي أحمد",
  role: "user" as const,
  lawyer_id: null,
  is_active: true,
};

const assistantProfile = {
  id: "assistant-1",
  full_name: "مساعد المكتب",
  role: "user" as const,
  lawyer_id: "lawyer-1",
  is_active: true,
};

test("version helpers validate, compare, and suggest next versions accurately", () => {
  assert.equal(isValidVersionNumber("1.0"), true);
  assert.equal(isValidVersionNumber("2.3.1"), true);
  assert.equal(isValidVersionNumber("1"), false);
  assert.equal(isValidVersionNumber("v1.0"), false);

  assert.ok(compareVersionNumbers("1.2", "1.1") > 0);
  assert.ok(compareVersionNumbers("2.0", "1.9") > 0);
  assert.equal(compareVersionNumbers("1.0", "1.0.0"), 0);

  const defaults = buildDefaultLegalBundle();
  assert.equal(suggestNextVersion(defaults.versions.privacy, "minor"), "1.1");
  assert.equal(suggestNextVersion(defaults.versions.privacy, "major"), "2.0");
});

test("parseLegalTextBlocks handles headings, bullets, and paragraphs safely", () => {
  const blocks = parseLegalTextBlocks(
    "## العنوان الأول\nفقرة تمهيدية واضحة.\n- البند الأول\n• البند الثاني",
  );
  assert.deepEqual(blocks, [
    { type: "heading", text: "العنوان الأول" },
    { type: "paragraph", text: "فقرة تمهيدية واضحة." },
    { type: "list_item", text: "البند الأول" },
    { type: "list_item", text: "البند الثاني" },
  ]);
});

test("only active platform super-admin passes authorization guard", () => {
  assert.equal(isPlatformAdminProfile(adminProfile), true);
  assert.equal(isPlatformAdminProfile(lawyerProfile), false);
  assert.equal(isPlatformAdminProfile(assistantProfile), false);
  assert.equal(
    isPlatformAdminProfile({ ...adminProfile, lawyer_id: "lawyer-1" }),
    false,
  );
  assert.equal(
    isPlatformAdminProfile({ ...adminProfile, is_active: false }),
    false,
  );

  assert.doesNotThrow(() => assertPlatformAdmin(adminProfile));
  assert.throws(() => assertPlatformAdmin(lawyerProfile));
  assert.throws(() => assertPlatformAdmin(assistantProfile));
});

test("full lifecycle: draft, publish without overwriting v1.0, consent counts, re-consent gate, toggle, and audit logs", async () => {
  resetLegalStorageCapabilityCache();
  const { client, store } = createMockSupabase();

  // 1. Initial load falls back cleanly with v1.0 published
  const initial = await fetchLegalDocuments({ supabaseClient: client, includeDrafts: true });
  assert.equal(initial.storageMode, "system_settings_fallback");
  assert.equal(initial.activePublished.privacy?.version_number, "1.0");
  assert.equal(initial.activePublished.terms?.version_number, "1.0");

  // 2. Non-admin cannot create draft or read all consents
  await assert.rejects(() =>
    saveLegalVersionDraft({
      actorProfile: lawyerProfile,
      docType: "privacy",
      versionNumber: "1.1",
      title: "سياسة محدثة",
      content: "نص تجريبي غير مصرح به لإدارة السياسات القانونية.",
      summary: "اختبار صلاحية",
      supabaseClient: client,
    }),
  );
  await assert.rejects(() =>
    fetchAllLegalConsentsForAdmin({ actorProfile: assistantProfile, supabaseClient: client }),
  );

  // 3. New user with no consents has 2 pending consents (privacy + terms v1.0)
  const pendingNew = getPendingLegalConsents(initial, []);
  assert.equal(pendingNew.length, 2);

  // 4. User 1 accepts v1.0 for both docs at signup (duplicate call must deduplicate)
  await recordUserLegalConsents({
    userId: "user-1",
    userName: "المحامي الأول",
    items: [
      { doc_type: "privacy", version_number: "1.0" },
      { doc_type: "terms", version_number: "1.0" },
    ],
    source: "signup",
    supabaseClient: client,
  });
  await recordUserLegalConsents({
    userId: "user-1",
    userName: "المحامي الأول",
    items: [{ doc_type: "privacy", version_number: "1.0" }],
    source: "signup",
    supabaseClient: client,
  });

  // 5. User 2 accepts privacy v1.0 only
  await recordUserLegalConsents({
    userId: "user-2",
    userName: "المحامي الثاني",
    items: [{ doc_type: "privacy", version_number: "1.0" }],
    source: "signup",
    supabaseClient: client,
  });

  const user1ConsentsV1 = await fetchUserLegalConsents("user-1", { supabaseClient: client });
  assert.equal(user1ConsentsV1.length, 2);
  assert.equal(getPendingLegalConsents(initial, user1ConsentsV1).length, 0);

  // 6. Admin saves draft v1.1 of Privacy Policy (must NOT affect active published v1.0)
  const draftRes = await saveLegalVersionDraft({
    actorProfile: adminProfile,
    docType: "privacy",
    versionNumber: "1.1",
    title: "سياسة الخصوصية وحماية البيانات",
    content: "## تحديث الخصوصية\nتم تحديث بنود حفظ الوثائق والمزامنة السحابية الآمنة.",
    summary: "توضيح مدة الحفظ السحابي",
    supabaseClient: client,
  });
  assert.equal(draftRes.version.status, "draft");
  assert.equal(draftRes.bundle.activePublished.privacy?.version_number, "1.0");
  assert.equal(getPendingLegalConsents(draftRes.bundle, user1ConsentsV1).length, 0);

  // 7. Admin publishes v1.1 — v1.0 MUST be preserved as archived (never deleted!)
  const pubRes = await publishLegalVersion({
    actorProfile: adminProfile,
    docType: "privacy",
    versionId: draftRes.version.id,
    supabaseClient: client,
  });
  assert.equal(pubRes.bundle.activePublished.privacy?.version_number, "1.1");
  const archivedV1 = pubRes.bundle.versions.privacy.find((v) => v.version_number === "1.0");
  assert.ok(archivedV1, "Previous version v1.0 must remain in history");
  assert.equal(archivedV1.status, "archived");
  assert.equal(archivedV1.is_active, false);

  // 8. Editing a published version directly must throw
  await assert.rejects(() =>
    saveLegalVersionDraft({
      actorProfile: adminProfile,
      docType: "privacy",
      versionNumber: "1.1",
      title: "محاولة تعديل منشور",
      content: "لا يجب السماح بتعديل إصدار منشور مباشرة.",
      summary: "تعديل محظور",
      editingVersionId: pubRes.version.id,
      supabaseClient: client,
    }),
  );

  // 9. User 1 is now prompted to re-consent ONLY to privacy v1.1 (terms v1.0 already accepted)
  const pendingAfterPub = getPendingLegalConsents(pubRes.bundle, user1ConsentsV1);
  assert.equal(pendingAfterPub.length, 1);
  assert.equal(pendingAfterPub[0].doc_type, "privacy");
  assert.equal(pendingAfterPub[0].document.version_number, "1.1");

  // 10. User 1 accepts privacy v1.1
  await recordUserLegalConsents({
    userId: "user-1",
    userName: "المحامي الأول",
    items: [{ doc_type: "privacy", version_number: "1.1" }],
    source: "reconsent",
    supabaseClient: client,
  });
  const user1AfterReconsent = await fetchUserLegalConsents("user-1", { supabaseClient: client });
  assert.equal(getPendingLegalConsents(pubRes.bundle, user1AfterReconsent).length, 0);

  // 11. Admin sees exact unique accepted user counts per version
  const allConsents = await fetchAllLegalConsentsForAdmin({
    actorProfile: adminProfile,
    supabaseClient: client,
  });
  const counts = buildConsentCountsByVersion(allConsents);
  assert.equal(counts["privacy:1.0"], 2);
  assert.equal(counts["privacy:1.1"], 1);
  assert.equal(counts["terms:1.0"], 1);

  // 12. Admin disables Terms display -> not required in pending consents
  const disabledBundle = await toggleLegalDocumentEnabled({
    actorProfile: adminProfile,
    docType: "terms",
    isEnabled: false,
    supabaseClient: client,
  });
  assert.equal(disabledBundle.settings.terms.is_enabled, false);
  const pendingForFresh = getPendingLegalConsents(disabledBundle, []);
  assert.equal(pendingForFresh.length, 1);
  assert.equal(pendingForFresh[0].doc_type, "privacy");

  // 13. Admin re-enables Terms display
  const enabledBundle = await toggleLegalDocumentEnabled({
    actorProfile: adminProfile,
    docType: "terms",
    isEnabled: true,
    supabaseClient: client,
  });
  assert.equal(enabledBundle.settings.terms.is_enabled, true);

  // 14. Verify admin audit logs recorded all legal policy mutations
  const policyLogs = store.audit_logs.filter(
    (l) => l.entity_type === LEGAL_POLICY_AUDIT_ENTITY,
  );
  const actions = policyLogs.map((l) => l.action);
  assert.ok(actions.includes("CREATE_LEGAL_VERSION"));
  assert.ok(actions.includes("PUBLISH_LEGAL_VERSION"));
  assert.ok(actions.includes("DEACTIVATE_LEGAL_POLICY"));
  assert.ok(actions.includes("ACTIVATE_LEGAL_POLICY"));

  // 15. Verify user consents are stored under dedicated entity_type for isolation
  const consentLogs = store.audit_logs.filter(
    (l) => l.entity_type === LEGAL_CONSENT_AUDIT_ENTITY,
  );
  assert.equal(consentLogs.length, 4); // u1:p1.0, u1:t1.0, u2:p1.0, u1:p1.1 (no duplicates)
});

test("UI & security source invariants hold across legal policy components and pages", () => {
  const root = process.cwd();
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

  // No dangerouslySetInnerHTML in new legal UI files
  for (const rel of [
    "components/LegalDocumentModal.tsx",
    "components/LegalConsentGateModal.tsx",
    "pages/AdminLegalPoliciesPage.tsx",
    "utils/legalDocuments.ts",
  ]) {
    assert.equal(
      read(rel).includes("dangerouslySetInnerHTML"),
      false,
      `${rel} must not use dangerouslySetInnerHTML`,
    );
  }

  // Signup checkboxes must start unchecked
  const loginSrc = read("pages/LoginPage.tsx");
  assert.match(loginSrc, /accepted_privacy.*useState\(false\)/);
  assert.match(loginSrc, /accepted_terms.*useState\(false\)/);

  // AdminDashboard contains the required Arabic section label
  const adminDashSrc = read("pages/AdminDashboard.tsx");
  assert.ok(adminDashSrc.includes("السياسات والاتفاقيات القانونية"));

  // Activity log views hide raw legal_consent rows from office/general streams
  for (const rel of [
    "pages/ActivityLogsPage.tsx",
    "components/ActivityLogsModal.tsx",
    "pages/AdminActivityLogsPage.tsx",
  ]) {
    assert.ok(
      read(rel).includes('entity_type !== "legal_consent"'),
      `${rel} must filter out legal_consent rows`,
    );
  }
});
