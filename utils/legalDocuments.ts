import { get_service_supabase_client, get_supabase_client } from "../supabaseClient";
import { Profile } from "../types";

export type LegalDocType = "privacy" | "terms";
export type LegalVersionStatus = "draft" | "published" | "archived";
export type LegalConsentSource = "signup" | "login_gate" | "reconsent" | "settings";

export interface LegalDocumentVersion {
  id: string;
  doc_type: LegalDocType;
  version_number: string;
  title: string;
  content: string;
  summary: string;
  status: LegalVersionStatus;
  is_active: boolean;
  created_at: string;
  created_by: string;
  created_by_name: string;
  updated_at: string;
  published_at: string | null;
  published_by: string | null;
  published_by_name: string;
}

export interface LegalDocumentSettings {
  doc_type: LegalDocType;
  title: string;
  is_enabled: boolean;
  active_version: string | null;
  last_updated_at: string;
  updated_by?: string | null;
}

export interface UserLegalConsent {
  id: string;
  user_id: string;
  user_name: string;
  doc_type: LegalDocType;
  version_number: string;
  status: "accepted";
  source: LegalConsentSource | string;
  consented_at: string;
}

export interface LegalDocumentsBundle {
  settings: Record<LegalDocType, LegalDocumentSettings>;
  versions: Record<LegalDocType, LegalDocumentVersion[]>;
  activePublished: Record<LegalDocType, LegalDocumentVersion | null>;
  loadedFromServer: boolean;
  storageMode: "dedicated_tables" | "system_settings_fallback" | "default";
}

export interface PendingLegalConsentItem {
  doc_type: LegalDocType;
  document: LegalDocumentVersion;
}

export const LEGAL_POLICY_AUDIT_ENTITY = "legal_policy";
export const LEGAL_CONSENT_AUDIT_ENTITY = "legal_consent";
export const LEGAL_CONSENT_AUDIT_ACTION = "LEGAL_CONSENT_ACCEPTED";

const SETTINGS_KEY_PRIVACY_VERSIONS = "legal_doc_privacy_versions";
const SETTINGS_KEY_TERMS_VERSIONS = "legal_doc_terms_versions";
const SETTINGS_KEY_DOC_SETTINGS = "legal_doc_settings";

const LOCAL_DOCS_CACHE_KEY = "lawyerAppLegalDocsCache_v1";
const LOCAL_CONSENTS_CACHE_PREFIX = "lawyerAppLegalConsentsCache_v1_";

export const LEGAL_DOC_LABELS: Record<LegalDocType, string> = {
  privacy: "سياسة الخصوصية وحماية البيانات",
  terms: "شروط الاستخدام وإخلاء المسؤولية القانونية",
};

export const DEFAULT_PRIVACY_POLICY_CONTENT = `## 1. مقدمة والتزامنا بالخصوصية
يحترم تطبيق **مكتب المحامي** خصوصية بيانات المحامين ومساعدي المكاتب والموكلين، ويلتزم بحمايتها وعدم مشاركتها أو بيعها لأي طرف ثالث خارج نطاق تشغيل الخدمة ومزامنتها للمكتب نفسه.

## 2. البيانات التي يحفظها التطبيق
يخزّن التطبيق البيانات التشغيلية التي يُدخلها المستخدم داخل مكتبه، وتشمل:
- بيانات الموكلين والقضايا والمراحل القضائية والجلسات والمواعيد.
- المهام الإدارية والمحاسبة المالية والفواتير وقوائم المساعدين.
- الوثائق والمرفقات المرتبطة بالقضايا.
- بيانات الحساب الأساسية (الاسم الكامل، رقم الجوال، الدور والصلاحيات) وسجل النشاطات وموافقات السياسات القانونية.

## 3. آلية الحفظ المحلي والمزامنة السحابية
- يعمل التطبيق وفق منهجية «العمل المحلي أولاً» باستخدام التخزين المحلي الآمن داخل المتصفح (IndexedDB) لتمكينك من العمل حتى عند انقطاع الإنترنت.
- عند توفر الاتصال بالإنترنت، تُزامن البيانات سحابياً عبر قاعدة بيانات مشفرة لربط أجهزة المكتب الواحد والمستخدمين المخولين فقط.
- تبقى الوثائق المحلية محفوظة على الجهاز ولا تُحذف تلقائياً، ولا يُحذف أي سجل أو وثيقة محلياً إلا بطلب حذف يدوي من مستخدم مخول بذلك.
- تُحفظ نسخ الوثائق في التخزين السحابي لمدة 30 يوماً، أو تُزال النسخة السحابية فور تأكيد تسليمها إلى جميع مستخدمي المكتب المخولين، مع بقاء النسخ المحلية محفوظة لدى المستخدمين.

## 4. مزامنة الأرشيف المحلي
تعمل ميزة «مزامنة الأرشيف المحلي» حصراً بين نسخة التطبيق على جهازك والمجلد الذي تحدده بنفسك على الحاسوب، ولا تُرسل محتويات ذلك المجلد إلى أي جهة خارجية.

## 5. عزل بيانات المكاتب والصلاحيات
- تُعزل بيانات كل مكتب قانوني عن المكاتب الأخرى بشكل كامل.
- يخضع دخول المساعدين لموافقة إدارة المنصة ثم قبول المحامي المدير وتحديد صلاحياتهم الدقيقة.
- لا يطّلع أي مستخدم على سجلات موافقات المستخدمين الآخرين باستثناء إدارة المنصة المخولة.

## 6. حقوق المستخدم وتحديث السياسة
يحق للمستخدم الاطلاع على بيانات حسابه وطلب تصحيحها أو تحديثها، والاطلاع على سجل موافقاته القانونية وتصدير نسخة احتياطية من بيانات مكتبه في أي وقت. وعند إصدار نسخة محدثة من هذه السياسة، يُطلب من المستخدم الاطلاع عليها والموافقة الصريحة قبل متابعة استخدام الخدمات.`;

export const DEFAULT_TERMS_OF_USE_CONTENT = `## 1. قبول الشروط
باستخدامك لتطبيق **مكتب المحامي** أو إنشاء حساب جديد فيه، فإنك تقر باطلاعك الكامل وموافقتك الصريحة على هذه الشروط وإخلاء المسؤولية القانونية، ولا يُعتد بمجرد التصفح أو تسجيل الدخول كموافقة على أي إصدار جديد دون تأكيد صريح.

## 2. الحسابات والتفعيل والاشتراك
- يتيح التسجيل الجديد فترة تجريبية مجانية وفق الشروط المعتمدة من إدارة المنصة تبدأ بعد تفعيل الحساب عبر رمز التفعيل الرسمي.
- يستلزم استمرار الوصول إلى الخدمات بعد انتهاء الفترة التجريبية تجديد الاشتراك بالتنسيق مع إدارة المنصة.
- يلتزم المستخدم بتقديم بيانات صحيحة والحفاظ على سرية كلمة المرور وبيانات الدخول.

## 3. مسؤولية المحامي المدير وإدارة الفريق
- يتحمل المحامي المدير كامل المسؤولية عن قبول أو إيقاف حسابات المساعدين المرتبطين بمكتبه، وتحديد صلاحياتهم وإلغائها عند الحاجة.
- يتحمل المستخدم مسؤولية صحة ودقة البيانات القانونية والمالية والمواعيد والجلسات المُدخلة في التطبيق، ومسؤولية الاحتفاظ بنسخ احتياطية دورية من بيانات مكتبه.

## 4. الاستخدام المسموح به والقيود
- يُحظر استخدام المنصة لأي غرض غير مشروع أو محاولة الوصول غير المصرح به إلى بيانات مكاتب أو مستخدمين آخرين.
- يُحظر على المستخدمين العاديين تعديل أو التلاعب بالسياسات العامة أو سجلات الموافقات القانونية.

## 5. إخلاء المسؤولية القانونية
- يقدم تطبيق **مكتب المحامي** أداة تقنية لتنظيم أعمال المكتب القانوني والمواعيد والأرشفة، ولا يُعد بديلاً عن التقدير المهني للمحامي أو التحقق الرسمي من سجلات المحاكم والمدد القانونية للطعون والإجراءات.
- لا تتحمل إدارة المنصة أي مسؤولية عن أضرار ناتجة عن إدخال بيانات خاطئة، أو إهمال مراجعة المواعيد والتنبيهات، أو منح صلاحيات غير مناسبة للمساعدين، أو انقطاع خدمات الإنترنت والأجهزة الخاصة بالمستخدم.

## 6. تحديث الشروط والإصدارات
تحتفظ إدارة المنصة بحق تحديث هذه الشروط عند الحاجة مع الاحتفاظ الكامل بجميع الإصدارات السابقة وسجل الموافقات المرتبط بكل إصدار. وعند نشر إصدار جديد، سيُطلب من المستخدمين الموافقة عليه قبل الاستمرار في استخدام التطبيق.`;

export function buildDefaultLegalBundle(): LegalDocumentsBundle {
  const defaultDate = "2026-12-22T00:00:00.000Z";
  const privacyV1: LegalDocumentVersion = {
    id: "privacy-v1.0",
    doc_type: "privacy",
    version_number: "1.0",
    title: LEGAL_DOC_LABELS.privacy,
    content: DEFAULT_PRIVACY_POLICY_CONTENT,
    summary: "الإصدار الأساسي لسياسة الخصوصية وحماية البيانات.",
    status: "published",
    is_active: true,
    created_at: defaultDate,
    created_by: "system",
    created_by_name: "إدارة المنصة",
    updated_at: defaultDate,
    published_at: defaultDate,
    published_by: "system",
    published_by_name: "إدارة المنصة",
  };
  const termsV1: LegalDocumentVersion = {
    id: "terms-v1.0",
    doc_type: "terms",
    version_number: "1.0",
    title: LEGAL_DOC_LABELS.terms,
    content: DEFAULT_TERMS_OF_USE_CONTENT,
    summary: "الإصدار الأساسي لشروط الاستخدام وإخلاء المسؤولية القانونية.",
    status: "published",
    is_active: true,
    created_at: defaultDate,
    created_by: "system",
    created_by_name: "إدارة المنصة",
    updated_at: defaultDate,
    published_at: defaultDate,
    published_by: "system",
    published_by_name: "إدارة المنصة",
  };

  return {
    settings: {
      privacy: {
        doc_type: "privacy",
        title: LEGAL_DOC_LABELS.privacy,
        is_enabled: true,
        active_version: "1.0",
        last_updated_at: defaultDate,
      },
      terms: {
        doc_type: "terms",
        title: LEGAL_DOC_LABELS.terms,
        is_enabled: true,
        active_version: "1.0",
        last_updated_at: defaultDate,
      },
    },
    versions: {
      privacy: [privacyV1],
      terms: [termsV1],
    },
    activePublished: {
      privacy: privacyV1,
      terms: termsV1,
    },
    loadedFromServer: false,
    storageMode: "default",
  };
}

export function isPlatformAdminProfile(
  profile: Partial<Profile> | null | undefined,
): boolean {
  return Boolean(
    profile &&
      profile.role === "admin" &&
      !profile.lawyer_id &&
      profile.is_active !== false,
  );
}

export function assertPlatformAdmin(
  profile: Partial<Profile> | null | undefined,
): void {
  if (!isPlatformAdminProfile(profile)) {
    throw new Error(
      "غير مصرح لك بإدارة السياسات القانونية أو الاطلاع على موافقات المستخدمين. هذه الصلاحية محصورة بإدارة المنصة العليا.",
    );
  }
}

export function normalizeVersionNumber(raw: string): string {
  return raw.trim().replace(/[^\d.]/g, "");
}

export function isValidVersionNumber(raw: string): boolean {
  const clean = raw.trim();
  return /^\d+(\.\d+){1,2}$/.test(clean);
}

export function compareVersionNumbers(a: string, b: string): number {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const av = pa[i] || 0;
    const bv = pb[i] || 0;
    if (av !== bv) return av - bv;
  }
  return 0;
}

export function suggestNextVersion(
  versions: LegalDocumentVersion[],
  bump: "minor" | "major" = "minor",
): string {
  if (!versions || versions.length === 0) return "1.0";
  const sorted = [...versions].sort((a, b) =>
    compareVersionNumbers(b.version_number, a.version_number),
  );
  const latest = sorted[0].version_number;
  const parts = latest.split(".").map((n) => parseInt(n, 10) || 0);
  const major = parts[0] ?? 1;
  const minor = parts[1] ?? 0;
  return bump === "major" ? `${major + 1}.0` : `${major}.${minor + 1}`;
}

export interface LegalTextBlock {
  type: "heading" | "paragraph" | "list_item";
  text: string;
}

export function parseLegalTextBlocks(content: string): LegalTextBlock[] {
  const lines = (content || "").replace(/\r\n/g, "\n").split("\n");
  const blocks: LegalTextBlock[] = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("### ") || line.startsWith("## ") || line.startsWith("# ")) {
      blocks.push({
        type: "heading",
        text: line.replace(/^#{1,3}\s+/, "").trim(),
      });
    } else if (line.startsWith("- ") || line.startsWith("* ") || line.startsWith("• ")) {
      blocks.push({
        type: "list_item",
        text: line.replace(/^[-*•]\s+/, "").trim(),
      });
    } else {
      blocks.push({
        type: "paragraph",
        text: line,
      });
    }
  }
  return blocks;
}

export function sortVersionsDesc(versions: LegalDocumentVersion[]): LegalDocumentVersion[] {
  return [...versions].sort((a, b) => {
    const cmp = compareVersionNumbers(b.version_number, a.version_number);
    if (cmp !== 0) return cmp;
    return String(b.created_at || "").localeCompare(String(a.created_at || ""));
  });
}

function getClient(override?: any) {
  return override || get_service_supabase_client() || get_supabase_client();
}

function isMissingTableError(error: any): boolean {
  if (!error) return false;
  const code = String(error.code || "");
  const msg = String(error.message || "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("could not find the table") ||
    msg.includes("schema cache")
  );
}

let dedicatedTablesAvailable: boolean | null = null;

export function resetLegalStorageCapabilityCache() {
  dedicatedTablesAvailable = null;
}

async function hasDedicatedLegalTables(client: any): Promise<boolean> {
  if (dedicatedTablesAvailable !== null) return dedicatedTablesAvailable;
  try {
    const { error } = await client
      .from("legal_documents")
      .select("doc_type")
      .limit(1);
    if (error && isMissingTableError(error)) {
      dedicatedTablesAvailable = false;
      return false;
    }
    if (!error) {
      dedicatedTablesAvailable = true;
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function buildActivePublishedMap(
  settings: Record<LegalDocType, LegalDocumentSettings>,
  versions: Record<LegalDocType, LegalDocumentVersion[]>,
): Record<LegalDocType, LegalDocumentVersion | null> {
  const resolve = (docType: LegalDocType): LegalDocumentVersion | null => {
    const list = versions[docType] || [];
    const targetVer = settings[docType]?.active_version;
    if (targetVer) {
      const exact = list.find(
        (v) => v.version_number === targetVer && v.status === "published",
      );
      if (exact) return exact;
    }
    const active = sortVersionsDesc(list).find(
      (v) => v.status === "published" && v.is_active,
    );
    if (active) return active;
    return sortVersionsDesc(list).find((v) => v.status === "published") || null;
  };
  return {
    privacy: resolve("privacy"),
    terms: resolve("terms"),
  };
}

function saveDocsCache(bundle: LegalDocumentsBundle) {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(LOCAL_DOCS_CACHE_KEY, JSON.stringify(bundle));
  } catch {
    // ignore storage quota issues
  }
}

export function loadCachedLegalDocuments(): LegalDocumentsBundle | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(LOCAL_DOCS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.settings && parsed?.versions) {
      return {
        ...parsed,
        activePublished: buildActivePublishedMap(parsed.settings, parsed.versions),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function saveUserConsentsCache(userId: string, consents: UserLegalConsent[]) {
  try {
    if (typeof localStorage === "undefined" || !userId) return;
    localStorage.setItem(
      `${LOCAL_CONSENTS_CACHE_PREFIX}${userId}`,
      JSON.stringify(consents),
    );
  } catch {
    // ignore
  }
}

export function loadCachedUserLegalConsents(userId: string): UserLegalConsent[] {
  try {
    if (typeof localStorage === "undefined" || !userId) return [];
    const raw = localStorage.getItem(`${LOCAL_CONSENTS_CACHE_PREFIX}${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function logLegalAdminAction(params: {
  actorProfile: Partial<Profile> | null | undefined;
  action: string;
  entityId: string;
  details: string;
  supabaseClient?: any;
}): Promise<void> {
  const { actorProfile, action, entityId, details, supabaseClient } = params;
  const userId = actorProfile?.id || "admin";
  const userName = actorProfile?.full_name || "إدارة المنصة";
  const createdAt = new Date().toISOString();

  // Save locally so admin log stays resilient
  try {
    if (typeof localStorage !== "undefined") {
      const localKey = "local_audit_logs";
      const existing = JSON.parse(localStorage.getItem(localKey) || "[]");
      const entry = {
        id: `legal_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        office_id: userId,
        user_id: userId,
        user_name: userName,
        action,
        entity_type: LEGAL_POLICY_AUDIT_ENTITY,
        entity_id: entityId,
        details,
        created_at: createdAt,
      };
      localStorage.setItem(
        localKey,
        JSON.stringify([entry, ...(Array.isArray(existing) ? existing : [])].slice(0, 500)),
      );
    }
  } catch {
    // ignore
  }

  const client = getClient(supabaseClient);
  if (!client) return;
  try {
    await client.from("audit_logs").insert([
      {
        office_id: userId,
        user_id: userId,
        user_name: userName,
        action,
        entity_type: LEGAL_POLICY_AUDIT_ENTITY,
        entity_id: entityId,
        details,
      },
    ]);
  } catch {
    // Non-fatal
  }
}

export async function fetchLegalDocuments(
  options?: { supabaseClient?: any; includeDrafts?: boolean },
): Promise<LegalDocumentsBundle> {
  const defaults = buildDefaultLegalBundle();
  const client = getClient(options?.supabaseClient);
  if (!client) {
    return loadCachedLegalDocuments() || defaults;
  }

  try {
    const useDedicated = await hasDedicatedLegalTables(client);
    if (useDedicated) {
      const [{ data: docsRows, error: docsErr }, { data: verRows, error: verErr }] =
        await Promise.all([
          client.from("legal_documents").select("*"),
          client.from("legal_document_versions").select("*"),
        ]);

      if (!docsErr && !verErr && Array.isArray(docsRows) && Array.isArray(verRows)) {
        const settings: Record<LegalDocType, LegalDocumentSettings> = {
          privacy: { ...defaults.settings.privacy },
          terms: { ...defaults.settings.terms },
        };
        const versions: Record<LegalDocType, LegalDocumentVersion[]> = {
          privacy: [],
          terms: [],
        };

        for (const row of docsRows) {
          if (row?.doc_type === "privacy" || row?.doc_type === "terms") {
            settings[row.doc_type] = {
              doc_type: row.doc_type,
              title: row.title || LEGAL_DOC_LABELS[row.doc_type],
              is_enabled: row.is_enabled !== false,
              active_version: row.active_version || null,
              last_updated_at: row.last_updated_at || new Date().toISOString(),
              updated_by: row.updated_by || null,
            };
          }
        }

        for (const row of verRows) {
          if (row?.doc_type === "privacy" || row?.doc_type === "terms") {
            if (!options?.includeDrafts && row.status !== "published" && row.status !== "archived") {
              continue;
            }
            versions[row.doc_type].push({
              id: String(row.id),
              doc_type: row.doc_type,
              version_number: String(row.version_number),
              title: String(row.title || LEGAL_DOC_LABELS[row.doc_type]),
              content: String(row.content || ""),
              summary: String(row.summary || ""),
              status: row.status,
              is_active: Boolean(row.is_active),
              created_at: row.created_at || new Date().toISOString(),
              created_by: row.created_by || "system",
              created_by_name: row.created_by_name || "",
              updated_at: row.updated_at || row.created_at || new Date().toISOString(),
              published_at: row.published_at || null,
              published_by: row.published_by || null,
              published_by_name: row.published_by_name || "",
            });
          }
        }

        if (versions.privacy.length === 0) versions.privacy = defaults.versions.privacy;
        if (versions.terms.length === 0) versions.terms = defaults.versions.terms;
        versions.privacy = sortVersionsDesc(versions.privacy);
        versions.terms = sortVersionsDesc(versions.terms);

        const bundle: LegalDocumentsBundle = {
          settings,
          versions,
          activePublished: buildActivePublishedMap(settings, versions),
          loadedFromServer: true,
          storageMode: "dedicated_tables",
        };
        saveDocsCache(bundle);
        return bundle;
      }
    }

    // Fallback: existing `system_settings` table (works immediately without SQL migration)
    const { data, error } = await client
      .from("system_settings")
      .select("key, value, updated_at")
      .in("key", [
        SETTINGS_KEY_PRIVACY_VERSIONS,
        SETTINGS_KEY_TERMS_VERSIONS,
        SETTINGS_KEY_DOC_SETTINGS,
      ]);

    if (error) {
      return loadCachedLegalDocuments() || defaults;
    }

    const settings: Record<LegalDocType, LegalDocumentSettings> = {
      privacy: { ...defaults.settings.privacy },
      terms: { ...defaults.settings.terms },
    };
    const versions: Record<LegalDocType, LegalDocumentVersion[]> = {
      privacy: [...defaults.versions.privacy],
      terms: [...defaults.versions.terms],
    };

    for (const row of data || []) {
      if (!row?.value) continue;
      try {
        const parsed = JSON.parse(row.value);
        if (row.key === SETTINGS_KEY_PRIVACY_VERSIONS && Array.isArray(parsed) && parsed.length > 0) {
          versions.privacy = sortVersionsDesc(parsed);
        }
        if (row.key === SETTINGS_KEY_TERMS_VERSIONS && Array.isArray(parsed) && parsed.length > 0) {
          versions.terms = sortVersionsDesc(parsed);
        }
        if (row.key === SETTINGS_KEY_DOC_SETTINGS && parsed && typeof parsed === "object") {
          if (parsed.privacy) {
            settings.privacy = { ...settings.privacy, ...parsed.privacy, doc_type: "privacy" };
          }
          if (parsed.terms) {
            settings.terms = { ...settings.terms, ...parsed.terms, doc_type: "terms" };
          }
        }
      } catch {
        // Keep defaults for corrupted row
      }
    }

    const bundle: LegalDocumentsBundle = {
      settings,
      versions,
      activePublished: buildActivePublishedMap(settings, versions),
      loadedFromServer: true,
      storageMode: "system_settings_fallback",
    };
    saveDocsCache(bundle);
    return bundle;
  } catch {
    return loadCachedLegalDocuments() || defaults;
  }
}

async function persistSystemSettingsBundle(
  client: any,
  settings: Record<LegalDocType, LegalDocumentSettings>,
  versions: Record<LegalDocType, LegalDocumentVersion[]>,
) {
  const now = new Date().toISOString();
  const rows = [
    {
      key: SETTINGS_KEY_DOC_SETTINGS,
      value: JSON.stringify(settings),
      updated_at: now,
    },
    {
      key: SETTINGS_KEY_PRIVACY_VERSIONS,
      value: JSON.stringify(sortVersionsDesc(versions.privacy)),
      updated_at: now,
    },
    {
      key: SETTINGS_KEY_TERMS_VERSIONS,
      value: JSON.stringify(sortVersionsDesc(versions.terms)),
      updated_at: now,
    },
  ];
  const { error } = await client
    .from("system_settings")
    .upsert(rows, { onConflict: "key" });
  if (error) throw new Error(error.message);
}

export async function saveLegalVersionDraft(params: {
  actorProfile: Partial<Profile> | null | undefined;
  docType: LegalDocType;
  versionNumber: string;
  title: string;
  content: string;
  summary: string;
  editingVersionId?: string | null;
  supabaseClient?: any;
}): Promise<{ bundle: LegalDocumentsBundle; version: LegalDocumentVersion }> {
  assertPlatformAdmin(params.actorProfile);
  const client = getClient(params.supabaseClient);
  if (!client) throw new Error("تعذر الاتصال بقاعدة البيانات.");

  const cleanVersion = normalizeVersionNumber(params.versionNumber);
  if (!isValidVersionNumber(cleanVersion)) {
    throw new Error("صيغة رقم الإصدار غير صالحة. استخدم مثل: 1.0 أو 1.1 أو 2.0");
  }
  const cleanContent = params.content.trim();
  if (cleanContent.length < 20) {
    throw new Error("يرجى إدخال نص قانوني واضح ومكتمل قبل الحفظ.");
  }
  const cleanTitle = params.title.trim() || LEGAL_DOC_LABELS[params.docType];
  const cleanSummary = params.summary.trim();

  const currentBundle = await fetchLegalDocuments({
    supabaseClient: client,
    includeDrafts: true,
  });
  const list = [...(currentBundle.versions[params.docType] || [])];
  const now = new Date().toISOString();
  const actorId = params.actorProfile?.id || "admin";
  const actorName = params.actorProfile?.full_name || "إدارة المنصة";

  let savedVersion: LegalDocumentVersion;
  let actionType: string;

  if (params.editingVersionId) {
    const idx = list.findIndex((v) => v.id === params.editingVersionId);
    if (idx === -1) throw new Error("الإصدار المحدد غير موجود.");
    const existing = list[idx];
    if (existing.status !== "draft") {
      throw new Error(
        "لا يمكن تعديل إصدار منشور أو سابق مباشرةً لحفظ سجل الموافقات. يرجى إنشاء إصدار جديد.",
      );
    }
    const conflict = list.find(
      (v) => v.id !== existing.id && v.version_number === cleanVersion,
    );
    if (conflict) {
      throw new Error(`رقم الإصدار ${cleanVersion} مستخدم مسبقاً لهذه الوثيقة.`);
    }
    savedVersion = {
      ...existing,
      version_number: cleanVersion,
      title: cleanTitle,
      content: cleanContent,
      summary: cleanSummary,
      updated_at: now,
    };
    list[idx] = savedVersion;
    actionType = "UPDATE_LEGAL_VERSION";
  } else {
    const conflict = list.find((v) => v.version_number === cleanVersion);
    if (conflict) {
      throw new Error(
        `رقم الإصدار ${cleanVersion} موجود مسبقاً. يرجى اختيار رقم إصدار جديد.`,
      );
    }
    savedVersion = {
      id: `${params.docType}-v${cleanVersion}-${Date.now()}`,
      doc_type: params.docType,
      version_number: cleanVersion,
      title: cleanTitle,
      content: cleanContent,
      summary: cleanSummary,
      status: "draft",
      is_active: false,
      created_at: now,
      created_by: actorId,
      created_by_name: actorName,
      updated_at: now,
      published_at: null,
      published_by: null,
      published_by_name: "",
    };
    list.unshift(savedVersion);
    actionType = "CREATE_LEGAL_VERSION";
  }

  const nextSettings = {
    ...currentBundle.settings,
    [params.docType]: {
      ...currentBundle.settings[params.docType],
      last_updated_at: now,
      updated_by: actorId,
    },
  };
  const nextVersions = {
    ...currentBundle.versions,
    [params.docType]: sortVersionsDesc(list),
  };

  if (currentBundle.storageMode === "dedicated_tables") {
    const { error } = await client.from("legal_document_versions").upsert(
      [
        {
          id: savedVersion.id,
          doc_type: savedVersion.doc_type,
          version_number: savedVersion.version_number,
          title: savedVersion.title,
          content: savedVersion.content,
          summary: savedVersion.summary,
          status: savedVersion.status,
          is_active: savedVersion.is_active,
          created_at: savedVersion.created_at,
          created_by: savedVersion.created_by === "system" ? null : savedVersion.created_by,
          created_by_name: savedVersion.created_by_name,
          updated_at: savedVersion.updated_at,
        },
      ],
      { onConflict: "id" },
    );
    if (error) throw new Error(error.message);
  } else {
    await persistSystemSettingsBundle(client, nextSettings, nextVersions);
  }

  const updatedBundle: LegalDocumentsBundle = {
    ...currentBundle,
    settings: nextSettings,
    versions: nextVersions,
    activePublished: buildActivePublishedMap(nextSettings, nextVersions),
  };
  saveDocsCache(updatedBundle);

  await logLegalAdminAction({
    actorProfile: params.actorProfile,
    action: actionType,
    entityId: `${params.docType}:${savedVersion.version_number}`,
    details: `${actionType === "CREATE_LEGAL_VERSION" ? "إنشاء مسودة إصدار جديد" : "تعديل مسودة إصدار"} من ${LEGAL_DOC_LABELS[params.docType]} (الإصدار ${savedVersion.version_number})`,
    supabaseClient: client,
  });

  return { bundle: updatedBundle, version: savedVersion };
}

export async function publishLegalVersion(params: {
  actorProfile: Partial<Profile> | null | undefined;
  docType: LegalDocType;
  versionId?: string | null;
  versionNumber?: string;
  title?: string;
  content?: string;
  summary?: string;
  supabaseClient?: any;
}): Promise<{ bundle: LegalDocumentsBundle; version: LegalDocumentVersion }> {
  assertPlatformAdmin(params.actorProfile);
  const client = getClient(params.supabaseClient);
  if (!client) throw new Error("تعذر الاتصال بقاعدة البيانات.");

  let workingBundle = await fetchLegalDocuments({
    supabaseClient: client,
    includeDrafts: true,
  });
  let targetVersionId = params.versionId || null;

  // If caller passed content directly without a draft id, save a new draft first
  if (!targetVersionId) {
    if (!params.versionNumber || !params.content) {
      throw new Error("يرجى تحديد رقم الإصدار ونص الوثيقة قبل النشر.");
    }
    const created = await saveLegalVersionDraft({
      actorProfile: params.actorProfile,
      docType: params.docType,
      versionNumber: params.versionNumber,
      title: params.title || LEGAL_DOC_LABELS[params.docType],
      content: params.content,
      summary: params.summary || "",
      supabaseClient: client,
    });
    workingBundle = created.bundle;
    targetVersionId = created.version.id;
  }

  const list = [...(workingBundle.versions[params.docType] || [])];
  const idx = list.findIndex((v) => v.id === targetVersionId);
  if (idx === -1) throw new Error("تعذر العثور على الإصدار المراد نشره.");

  const now = new Date().toISOString();
  const actorId = params.actorProfile?.id || "admin";
  const actorName = params.actorProfile?.full_name || "إدارة المنصة";

  const nextList = list.map((v) => {
    if (v.id === targetVersionId) {
      return {
        ...v,
        status: "published" as const,
        is_active: true,
        updated_at: now,
        published_at: now,
        published_by: actorId,
        published_by_name: actorName,
      };
    }
    if (v.status === "published" || v.is_active) {
      // Preserve previous published version as archived (NEVER delete it)
      return {
        ...v,
        status: "archived" as const,
        is_active: false,
      };
    }
    return v;
  });

  const publishedVersion = nextList.find((v) => v.id === targetVersionId)!;
  const nextSettings = {
    ...workingBundle.settings,
    [params.docType]: {
      ...workingBundle.settings[params.docType],
      title: publishedVersion.title,
      active_version: publishedVersion.version_number,
      last_updated_at: now,
      updated_by: actorId,
    },
  };
  const nextVersions = {
    ...workingBundle.versions,
    [params.docType]: sortVersionsDesc(nextList),
  };

  if (workingBundle.storageMode === "dedicated_tables") {
    // Archive previously published versions first
    await client
      .from("legal_document_versions")
      .update({ status: "archived", is_active: false })
      .eq("doc_type", params.docType)
      .neq("id", publishedVersion.id)
      .eq("status", "published");

    const { error: pubErr } = await client
      .from("legal_document_versions")
      .update({
        status: "published",
        is_active: true,
        updated_at: now,
        published_at: now,
        published_by: actorId === "system" ? null : actorId,
        published_by_name: actorName,
      })
      .eq("id", publishedVersion.id);
    if (pubErr) throw new Error(pubErr.message);

    const { error: docErr } = await client.from("legal_documents").upsert(
      [
        {
          doc_type: params.docType,
          title: publishedVersion.title,
          is_enabled: nextSettings[params.docType].is_enabled,
          active_version: publishedVersion.version_number,
          last_updated_at: now,
          updated_by: actorId === "system" ? null : actorId,
        },
      ],
      { onConflict: "doc_type" },
    );
    if (docErr) throw new Error(docErr.message);
  } else {
    await persistSystemSettingsBundle(client, nextSettings, nextVersions);
  }

  const updatedBundle: LegalDocumentsBundle = {
    ...workingBundle,
    settings: nextSettings,
    versions: nextVersions,
    activePublished: buildActivePublishedMap(nextSettings, nextVersions),
  };
  saveDocsCache(updatedBundle);

  await logLegalAdminAction({
    actorProfile: params.actorProfile,
    action: "PUBLISH_LEGAL_VERSION",
    entityId: `${params.docType}:${publishedVersion.version_number}`,
    details: `نشر الإصدار ${publishedVersion.version_number} من ${LEGAL_DOC_LABELS[params.docType]}${publishedVersion.summary ? ` — ${publishedVersion.summary}` : ""}`,
    supabaseClient: client,
  });

  return { bundle: updatedBundle, version: publishedVersion };
}

export async function toggleLegalDocumentEnabled(params: {
  actorProfile: Partial<Profile> | null | undefined;
  docType: LegalDocType;
  isEnabled: boolean;
  supabaseClient?: any;
}): Promise<LegalDocumentsBundle> {
  assertPlatformAdmin(params.actorProfile);
  const client = getClient(params.supabaseClient);
  if (!client) throw new Error("تعذر الاتصال بقاعدة البيانات.");

  const currentBundle = await fetchLegalDocuments({
    supabaseClient: client,
    includeDrafts: true,
  });
  const now = new Date().toISOString();
  const actorId = params.actorProfile?.id || "admin";

  const nextSettings = {
    ...currentBundle.settings,
    [params.docType]: {
      ...currentBundle.settings[params.docType],
      is_enabled: params.isEnabled,
      last_updated_at: now,
      updated_by: actorId,
    },
  };

  if (currentBundle.storageMode === "dedicated_tables") {
    const { error } = await client.from("legal_documents").upsert(
      [
        {
          doc_type: params.docType,
          title: nextSettings[params.docType].title,
          is_enabled: params.isEnabled,
          active_version: nextSettings[params.docType].active_version,
          last_updated_at: now,
          updated_by: actorId === "system" ? null : actorId,
        },
      ],
      { onConflict: "doc_type" },
    );
    if (error) throw new Error(error.message);
  } else {
    await persistSystemSettingsBundle(client, nextSettings, currentBundle.versions);
  }

  const updatedBundle: LegalDocumentsBundle = {
    ...currentBundle,
    settings: nextSettings,
    activePublished: buildActivePublishedMap(nextSettings, currentBundle.versions),
  };
  saveDocsCache(updatedBundle);

  await logLegalAdminAction({
    actorProfile: params.actorProfile,
    action: params.isEnabled ? "ACTIVATE_LEGAL_POLICY" : "DEACTIVATE_LEGAL_POLICY",
    entityId: params.docType,
    details: `${params.isEnabled ? "تفعيل عرض" : "إيقاف عرض"} ${LEGAL_DOC_LABELS[params.docType]}`,
    supabaseClient: client,
  });

  return updatedBundle;
}

function parseConsentFromAuditRow(row: any): UserLegalConsent | null {
  if (!row || row.entity_type !== LEGAL_CONSENT_AUDIT_ENTITY) return null;
  try {
    const parsed =
      typeof row.details === "string" ? JSON.parse(row.details) : row.details;
    const docType = parsed?.doc_type;
    const versionNumber = parsed?.version_number;
    if (
      (docType !== "privacy" && docType !== "terms") ||
      typeof versionNumber !== "string" ||
      !versionNumber.trim()
    ) {
      return null;
    }
    return {
      id: String(row.id || `${row.user_id}:${docType}:${versionNumber}`),
      user_id: String(row.user_id || ""),
      user_name: String(row.user_name || parsed?.user_name || ""),
      doc_type: docType,
      version_number: versionNumber,
      status: "accepted",
      source: String(parsed?.source || "signup"),
      consented_at: String(parsed?.consented_at || row.created_at || new Date().toISOString()),
    };
  } catch {
    return null;
  }
}

export async function fetchUserLegalConsents(
  userId: string,
  options?: { supabaseClient?: any },
): Promise<UserLegalConsent[]> {
  if (!userId) return [];
  const client = getClient(options?.supabaseClient);
  if (!client) return loadCachedUserLegalConsents(userId);

  try {
    const useDedicated = await hasDedicatedLegalTables(client);
    if (useDedicated) {
      const { data, error } = await client
        .from("user_legal_consents")
        .select("*")
        .eq("user_id", userId)
        .order("consented_at", { ascending: false });
      if (!error && Array.isArray(data)) {
        const consents: UserLegalConsent[] = data.map((r: any) => ({
          id: String(r.id),
          user_id: String(r.user_id),
          user_name: String(r.user_name || ""),
          doc_type: r.doc_type,
          version_number: String(r.version_number),
          status: "accepted",
          source: String(r.source || "signup"),
          consented_at: String(r.consented_at),
        }));
        saveUserConsentsCache(userId, consents);
        return consents;
      }
    }

    const { data, error } = await client
      .from("audit_logs")
      .select("id, user_id, user_name, action, entity_type, entity_id, details, created_at")
      .eq("entity_type", LEGAL_CONSENT_AUDIT_ENTITY)
      .eq("user_id", userId)
      .order("created_at", { ascending: false });

    if (error || !Array.isArray(data)) {
      return loadCachedUserLegalConsents(userId);
    }

    const parsed = data
      .map(parseConsentFromAuditRow)
      .filter((c): c is UserLegalConsent => Boolean(c));
    saveUserConsentsCache(userId, parsed);
    return parsed;
  } catch {
    return loadCachedUserLegalConsents(userId);
  }
}

export async function recordUserLegalConsents(params: {
  userId: string;
  userName?: string;
  items: Array<{ doc_type: LegalDocType; version_number: string }>;
  source: LegalConsentSource;
  supabaseClient?: any;
}): Promise<UserLegalConsent[]> {
  const { userId, userName = "", items, source, supabaseClient } = params;
  if (!userId || !items || items.length === 0) return [];
  const client = getClient(supabaseClient);
  if (!client) throw new Error("تعذر الاتصال بقاعدة البيانات لتسجيل الموافقة.");

  const existing = await fetchUserLegalConsents(userId, { supabaseClient: client });
  const existingKeys = new Set(
    existing.map((c) => `${c.doc_type}:${c.version_number}`),
  );
  const uniqueToInsert = items.filter((item) => {
    const key = `${item.doc_type}:${item.version_number}`;
    if (existingKeys.has(key)) return false;
    existingKeys.add(key);
    return true;
  });

  if (uniqueToInsert.length === 0) return existing;

  const now = new Date().toISOString();
  const useDedicated = await hasDedicatedLegalTables(client);
  const recorded: UserLegalConsent[] = [];

  if (useDedicated) {
    const rows = uniqueToInsert.map((item) => ({
      user_id: userId,
      user_name: userName,
      doc_type: item.doc_type,
      version_number: item.version_number,
      status: "accepted" as const,
      source,
      consented_at: now,
    }));
    const { data, error } = await client
      .from("user_legal_consents")
      .upsert(rows, { onConflict: "user_id,doc_type,version_number", ignoreDuplicates: true })
      .select("*");
    if (error) throw new Error(error.message);
    for (const r of data || rows) {
      recorded.push({
        id: String(r.id || `${userId}:${r.doc_type}:${r.version_number}`),
        user_id: userId,
        user_name: String(r.user_name || userName),
        doc_type: r.doc_type,
        version_number: String(r.version_number),
        status: "accepted",
        source: String(r.source || source),
        consented_at: String(r.consented_at || now),
      });
    }
  } else {
    const auditRows = uniqueToInsert.map((item) => ({
      office_id: userId,
      user_id: userId,
      user_name: userName,
      action: LEGAL_CONSENT_AUDIT_ACTION,
      entity_type: LEGAL_CONSENT_AUDIT_ENTITY,
      entity_id: `${item.doc_type}:${item.version_number}`,
      details: JSON.stringify({
        doc_type: item.doc_type,
        version_number: item.version_number,
        status: "accepted",
        source,
        user_name: userName,
        consented_at: now,
      }),
    }));
    const { error } = await client.from("audit_logs").insert(auditRows);
    if (error) throw new Error(error.message);
    for (const item of uniqueToInsert) {
      recorded.push({
        id: `${userId}:${item.doc_type}:${item.version_number}`,
        user_id: userId,
        user_name: userName,
        doc_type: item.doc_type,
        version_number: item.version_number,
        status: "accepted",
        source,
        consented_at: now,
      });
    }
  }

  const merged = [...recorded, ...existing];
  saveUserConsentsCache(userId, merged);
  return merged;
}

export function getPendingLegalConsents(
  bundle: LegalDocumentsBundle | null | undefined,
  userConsents: UserLegalConsent[] | null | undefined,
): PendingLegalConsentItem[] {
  if (!bundle) return [];
  const acceptedSet = new Set(
    (userConsents || [])
      .filter((c) => c.status === "accepted")
      .map((c) => `${c.doc_type}:${c.version_number}`),
  );
  const pending: PendingLegalConsentItem[] = [];
  for (const docType of ["privacy", "terms"] as LegalDocType[]) {
    if (!bundle.settings[docType]?.is_enabled) continue;
    const activeDoc = bundle.activePublished[docType];
    if (!activeDoc) continue;
    if (!acceptedSet.has(`${docType}:${activeDoc.version_number}`)) {
      pending.push({ doc_type: docType, document: activeDoc });
    }
  }
  return pending;
}

export async function fetchAllLegalConsentsForAdmin(params: {
  actorProfile: Partial<Profile> | null | undefined;
  supabaseClient?: any;
}): Promise<UserLegalConsent[]> {
  assertPlatformAdmin(params.actorProfile);
  const client = getClient(params.supabaseClient);
  if (!client) return [];

  const useDedicated = await hasDedicatedLegalTables(client);
  let rawConsents: UserLegalConsent[] = [];

  if (useDedicated) {
    const { data, error } = await client
      .from("user_legal_consents")
      .select("*")
      .order("consented_at", { ascending: false })
      .limit(5000);
    if (!error && Array.isArray(data)) {
      rawConsents = data.map((r: any) => ({
        id: String(r.id),
        user_id: String(r.user_id),
        user_name: String(r.user_name || ""),
        doc_type: r.doc_type,
        version_number: String(r.version_number),
        status: "accepted" as const,
        source: String(r.source || "signup"),
        consented_at: String(r.consented_at),
      }));
    }
  } else {
    const { data, error } = await client
      .from("audit_logs")
      .select("id, user_id, user_name, action, entity_type, entity_id, details, created_at")
      .eq("entity_type", LEGAL_CONSENT_AUDIT_ENTITY)
      .order("created_at", { ascending: false })
      .limit(5000);
    if (!error && Array.isArray(data)) {
      rawConsents = data
        .map(parseConsentFromAuditRow)
        .filter((c): c is UserLegalConsent => Boolean(c));
    }
  }

  // Deduplicate by (user_id, doc_type, version_number) keeping earliest accepted record
  const byKey = new Map<string, UserLegalConsent>();
  for (const consent of rawConsents) {
    if (!consent.user_id) continue;
    const key = `${consent.user_id}:${consent.doc_type}:${consent.version_number}`;
    if (!byKey.has(key)) {
      byKey.set(key, consent);
    }
  }
  return Array.from(byKey.values()).sort((a, b) =>
    String(b.consented_at).localeCompare(String(a.consented_at)),
  );
}

export function buildConsentCountsByVersion(
  consents: UserLegalConsent[],
): Record<string, number> {
  const uniqueUsersByVersion = new Map<string, Set<string>>();
  for (const c of consents || []) {
    if (c.status !== "accepted" || !c.user_id) continue;
    const verKey = `${c.doc_type}:${c.version_number}`;
    const set = uniqueUsersByVersion.get(verKey) || new Set<string>();
    set.add(c.user_id);
    uniqueUsersByVersion.set(verKey, set);
  }
  const counts: Record<string, number> = {};
  uniqueUsersByVersion.forEach((set, key) => {
    counts[key] = set.size;
  });
  return counts;
}

export function formatLegalDate(dateStr?: string | null): string {
  if (!dateStr) return "—";
  try {
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) return dateStr;
    return new Intl.DateTimeFormat("ar-SY", {
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);
  } catch {
    return dateStr;
  }
}
