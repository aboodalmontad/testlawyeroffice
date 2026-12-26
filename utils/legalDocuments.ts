import { logActivity } from "./auditLogger";
import {
  DEFAULT_PRIVACY_POLICY_CONTENT,
  DEFAULT_PRIVACY_POLICY_SUMMARY,
  DEFAULT_PRIVACY_POLICY_TITLE,
  DEFAULT_PRIVACY_POLICY_VERSION,
  DEFAULT_TERMS_OF_USE_CONTENT,
  DEFAULT_TERMS_OF_USE_SUMMARY,
  DEFAULT_TERMS_OF_USE_TITLE,
  DEFAULT_TERMS_OF_USE_VERSION,
} from "./defaultLegalContent";

export type LegalDocType = "privacy_policy" | "terms_of_use";
export type LegalDocStatus = "draft" | "published" | "archived";

export interface LegalDocumentRecord {
  id: string;
  doc_type: LegalDocType;
  version: string;
  title: string;
  content: string;
  summary_of_changes: string;
  status: LegalDocStatus;
  is_active: boolean;
  published_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface LegalConsentRecord {
  id: string;
  user_id: string;
  doc_type: LegalDocType;
  document_id: string;
  version: string;
  status: "accepted";
  accepted_at: string;
  user_agent: string | null;
  user_name?: string;
  user_mobile?: string;
  user_role?: string;
}

export interface LegalConsentWithProfile extends LegalConsentRecord {
  user_name: string;
  user_mobile: string;
  user_role: string;
}

export interface ActiveLegalDocumentsBundle {
  privacy_policy: LegalDocumentRecord | null;
  terms_of_use: LegalDocumentRecord | null;
  migrationMissing: boolean;
  error?: string;
}

export const LEGAL_DOC_META: Record<
  LegalDocType,
  {
    label: string;
    shortLabel: string;
    defaultTitle: string;
    checkboxLabel: string;
    description: string;
  }
> = {
  privacy_policy: {
    label: "سياسة الخصوصية وحماية البيانات",
    shortLabel: "سياسة الخصوصية",
    defaultTitle: "سياسة الخصوصية وحماية البيانات",
    checkboxLabel: "أوافق على سياسة الخصوصية وحماية البيانات.",
    description:
      "توضح كيف يتم حفظ ومعالجة بيانات المكاتب والموكلين والقضايا وحمايتها ومزامنتها.",
  },
  terms_of_use: {
    label: "شروط الاستخدام وإخلاء المسؤولية القانونية",
    shortLabel: "شروط الاستخدام",
    defaultTitle: "شروط الاستخدام وإخلاء المسؤولية القانونية",
    checkboxLabel: "أوافق على شروط الاستخدام وإخلاء المسؤولية القانونية.",
    description:
      "تنظم حقوق والتزامات مستخدمي المنصة، وصلاحيات المكاتب، وإخلاء المسؤولية القانونية.",
  },
};

export const LEGAL_DOC_TYPES: LegalDocType[] = [
  "privacy_policy",
  "terms_of_use",
];

const LEGAL_DOCS_STORAGE_KEY = "lawyer_office_legal_documents_v1";
const LEGAL_CONSENTS_STORAGE_KEY = "lawyer_office_legal_consents_v1";
const BUILTIN_PUBLISHED_AT = "2026-12-25T00:00:00.000Z";

function generateLocalId(prefix: string): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `${prefix}_${crypto.randomUUID()}`;
    }
  } catch {
    // ignore
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function getDefaultSeedDocuments(): LegalDocumentRecord[] {
  return [
    {
      id: "builtin_privacy_policy_v1_0",
      doc_type: "privacy_policy",
      version: DEFAULT_PRIVACY_POLICY_VERSION,
      title: DEFAULT_PRIVACY_POLICY_TITLE,
      content: DEFAULT_PRIVACY_POLICY_CONTENT,
      summary_of_changes: DEFAULT_PRIVACY_POLICY_SUMMARY,
      status: "published",
      is_active: true,
      published_at: BUILTIN_PUBLISHED_AT,
      created_by: "system",
      created_at: BUILTIN_PUBLISHED_AT,
      updated_at: BUILTIN_PUBLISHED_AT,
    },
    {
      id: "builtin_terms_of_use_v1_0",
      doc_type: "terms_of_use",
      version: DEFAULT_TERMS_OF_USE_VERSION,
      title: DEFAULT_TERMS_OF_USE_TITLE,
      content: DEFAULT_TERMS_OF_USE_CONTENT,
      summary_of_changes: DEFAULT_TERMS_OF_USE_SUMMARY,
      status: "published",
      is_active: true,
      published_at: BUILTIN_PUBLISHED_AT,
      created_by: "system",
      created_at: BUILTIN_PUBLISHED_AT,
      updated_at: BUILTIN_PUBLISHED_AT,
    },
  ];
}

function readStoredDocuments(): LegalDocumentRecord[] {
  const defaults = getDefaultSeedDocuments();
  if (typeof localStorage === "undefined") return defaults;

  try {
    const raw = localStorage.getItem(LEGAL_DOCS_STORAGE_KEY);
    if (!raw) {
      localStorage.setItem(LEGAL_DOCS_STORAGE_KEY, JSON.stringify(defaults));
      return defaults;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      localStorage.setItem(LEGAL_DOCS_STORAGE_KEY, JSON.stringify(defaults));
      return defaults;
    }

    // Ensure both document types always have at least their built-in default if missing
    const result: LegalDocumentRecord[] = [...parsed];
    for (const defDoc of defaults) {
      if (!result.some((d) => d.doc_type === defDoc.doc_type)) {
        result.push(defDoc);
      }
    }
    return result;
  } catch {
    return defaults;
  }
}

function writeStoredDocuments(docs: LegalDocumentRecord[]): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(LEGAL_DOCS_STORAGE_KEY, JSON.stringify(docs));
  } catch (err) {
    console.warn("Could not save legal documents locally:", err);
  }
}

function readStoredConsents(): LegalConsentRecord[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(LEGAL_CONSENTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeStoredConsents(consents: LegalConsentRecord[]): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(LEGAL_CONSENTS_STORAGE_KEY, JSON.stringify(consents));
  } catch (err) {
    console.warn("Could not save legal consents locally:", err);
  }
}

function getCurrentActor(): { id: string; name: string } {
  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem("lawyerAppLastUser");
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          id: String(parsed?.id || "admin"),
          name: String(
            parsed?.user_metadata?.full_name ||
              parsed?.email ||
              "مدير المنصة",
          ),
        };
      }
    }
  } catch {
    // ignore
  }
  return { id: "admin", name: "مدير المنصة" };
}

/** Built-in default text getter for admin reset button. */
export function getBuiltInDefaultContent(docType: LegalDocType): {
  title: string;
  content: string;
  summary: string;
} {
  if (docType === "privacy_policy") {
    return {
      title: DEFAULT_PRIVACY_POLICY_TITLE,
      content: DEFAULT_PRIVACY_POLICY_CONTENT,
      summary: DEFAULT_PRIVACY_POLICY_SUMMARY,
    };
  }
  return {
    title: DEFAULT_TERMS_OF_USE_TITLE,
    content: DEFAULT_TERMS_OF_USE_CONTENT,
    summary: DEFAULT_TERMS_OF_USE_SUMMARY,
  };
}

/** Suggests next semantic minor version (e.g., "1.0" -> "1.1", "2" -> "2.1"). */
export function suggestNextVersion(existingVersions: string[]): string {
  if (!existingVersions || existingVersions.length === 0) return "1.0";
  let bestMajor = 1;
  let bestMinor = -1;

  for (const raw of existingVersions) {
    const cleaned = String(raw || "").trim().replace(/^v/i, "");
    const match = cleaned.match(/^(\d+)(?:\.(\d+))?/);
    if (!match) continue;
    const major = parseInt(match[1], 10);
    const minor = match[2] !== undefined ? parseInt(match[2], 10) : 0;
    if (major > bestMajor || (major === bestMajor && minor > bestMinor)) {
      bestMajor = major;
      bestMinor = minor;
    }
  }

  if (bestMinor < 0) return "1.0";
  return `${bestMajor}.${bestMinor + 1}`;
}

export function formatLegalDate(dateStr?: string | null): string {
  if (!dateStr) return "غير محدد";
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

export function formatLegalDateShort(dateStr?: string | null): string {
  if (!dateStr) return "غير محدد";
  try {
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) return dateStr;
    return new Intl.DateTimeFormat("ar-SY", {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(d);
  } catch {
    return dateStr;
  }
}

/**
 * Safely parses plain-text policy content into structured blocks for React rendering.
 * Never outputs raw HTML or allows script injection.
 */
export type LegalContentBlock =
  | { type: "h1"; text: string }
  | { type: "h2"; text: string }
  | { type: "bullet"; text: string }
  | { type: "numbered"; marker: string; text: string }
  | { type: "paragraph"; text: string };

export function parseLegalContentBlocks(content: string): LegalContentBlock[] {
  const lines = String(content || "").split(/\r?\n/);
  const blocks: LegalContentBlock[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith("## ")) {
      blocks.push({ type: "h2", text: line.slice(3).trim() });
    } else if (line.startsWith("# ")) {
      blocks.push({ type: "h1", text: line.slice(2).trim() });
    } else if (
      line.startsWith("- ") ||
      line.startsWith("• ") ||
      line.startsWith("* ")
    ) {
      blocks.push({ type: "bullet", text: line.slice(2).trim() });
    } else {
      const numberedMatch = line.match(/^(\d+[).\-])\s+(.+)$/);
      if (numberedMatch) {
        blocks.push({
          type: "numbered",
          marker: numberedMatch[1],
          text: numberedMatch[2].trim(),
        });
      } else {
        blocks.push({ type: "paragraph", text: line });
      }
    }
  }

  return blocks;
}

/**
 * Returns the currently active & published version for each policy type.
 * Stored locally in the app (no database tables required).
 */
export async function fetchActiveLegalDocuments(): Promise<ActiveLegalDocumentsBundle> {
  const rows = readStoredDocuments()
    .filter((r) => r.status === "published" && r.is_active)
    .sort((a, b) => {
      const timeA = new Date(a.published_at || a.created_at).getTime();
      const timeB = new Date(b.published_at || b.created_at).getTime();
      return timeB - timeA;
    });

  return {
    privacy_policy:
      rows.find((r) => r.doc_type === "privacy_policy") || null,
    terms_of_use: rows.find((r) => r.doc_type === "terms_of_use") || null,
    migrationMissing: false,
  };
}

/**
 * Admin: returns all versions (draft, published, archived, disabled).
 */
export async function fetchAllLegalDocumentVersions(
  docType?: LegalDocType,
): Promise<{
  documents: LegalDocumentRecord[];
  migrationMissing: boolean;
}> {
  const docs = readStoredDocuments()
    .filter((d) => (!docType ? true : d.doc_type === docType))
    .sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    );

  return { documents: docs, migrationMissing: false };
}

/**
 * Admin: creates a brand new version without deleting or overwriting previous versions.
 */
export async function createLegalDocumentVersion(input: {
  doc_type: LegalDocType;
  version: string;
  title: string;
  content: string;
  summary_of_changes?: string;
  publishNow: boolean;
  is_active?: boolean;
}): Promise<LegalDocumentRecord> {
  const version = input.version.trim();
  const title = input.title.trim();
  const content = input.content.trim();
  const summary = String(input.summary_of_changes || "").trim();

  if (!version) throw new Error("يرجى تحديد رقم الإصدار.");
  if (!title) throw new Error("يرجى إدخال عنوان الوثيقة.");
  if (!content) throw new Error("يرجى إدخال نص الوثيقة القانونية.");

  const docs = readStoredDocuments();
  const duplicate = docs.find(
    (d) => d.doc_type === input.doc_type && d.version.trim() === version,
  );
  if (duplicate) {
    throw new Error(
      `رقم الإصدار (${version}) مستخدم مسبقاً لهذه الوثيقة. يرجى اختيار رقم إصدار جديد للحفاظ على سجل الإصدارات السابقة.`,
    );
  }

  const nowIso = new Date().toISOString();
  const actor = getCurrentActor();
  const isActive = input.is_active !== undefined ? input.is_active : true;

  const createdDoc: LegalDocumentRecord = {
    id: generateLocalId("legal"),
    doc_type: input.doc_type,
    version,
    title,
    content,
    summary_of_changes: summary,
    status: input.publishNow ? "published" : "draft",
    is_active: isActive,
    published_at: input.publishNow ? nowIso : null,
    created_by: actor.id,
    created_at: nowIso,
    updated_at: nowIso,
  };

  const nextDocs = docs.map((d) => {
    if (
      input.publishNow &&
      d.doc_type === input.doc_type &&
      d.status === "published"
    ) {
      return { ...d, status: "archived" as const, updated_at: nowIso };
    }
    return d;
  });

  nextDocs.unshift(createdDoc);
  writeStoredDocuments(nextDocs);

  await logActivity(
    actor.id,
    input.publishNow ? "LEGAL_POLICY_PUBLISH" : "LEGAL_POLICY_CREATE",
    "legal_policy",
    createdDoc.id,
    `${input.publishNow ? "نشر" : "إنشاء مسودة"} ${LEGAL_DOC_META[input.doc_type].shortLabel} - الإصدار ${version} (${title})`,
    actor.name,
    actor.id,
  );

  return createdDoc;
}

/**
 * Admin: edits an existing DRAFT version. Published/archived versions remain immutable.
 */
export async function updateDraftLegalDocument(input: {
  id: string;
  version: string;
  title: string;
  content: string;
  summary_of_changes?: string;
  is_active?: boolean;
}): Promise<LegalDocumentRecord> {
  const docs = readStoredDocuments();
  const existing = docs.find((d) => d.id === input.id);

  if (!existing) {
    throw new Error("تعذر العثور على المسودة المطلوبة.");
  }
  if (existing.status !== "draft") {
    throw new Error(
      "لا يمكن تعديل إصدار منشور أو مؤرشف مباشرة حفاظاً على سجل الموافقات. يرجى إنشاء إصدار جديد.",
    );
  }

  const version = input.version.trim();
  const title = input.title.trim();
  const content = input.content.trim();
  const summary = String(input.summary_of_changes || "").trim();

  if (!version) throw new Error("يرجى تحديد رقم الإصدار.");
  if (!title) throw new Error("يرجى إدخال عنوان الوثيقة.");
  if (!content) throw new Error("يرجى إدخال نص الوثيقة القانونية.");

  const duplicate = docs.find(
    (d) =>
      d.id !== input.id &&
      d.doc_type === existing.doc_type &&
      d.version.trim() === version,
  );
  if (duplicate) {
    throw new Error(`رقم الإصدار (${version}) مستخدم مسبقاً لهذه الوثيقة.`);
  }

  const nowIso = new Date().toISOString();
  const updatedDoc: LegalDocumentRecord = {
    ...existing,
    version,
    title,
    content,
    summary_of_changes: summary,
    is_active:
      input.is_active !== undefined ? input.is_active : existing.is_active,
    updated_at: nowIso,
  };

  writeStoredDocuments(docs.map((d) => (d.id === input.id ? updatedDoc : d)));

  const actor = getCurrentActor();
  await logActivity(
    actor.id,
    "LEGAL_POLICY_UPDATE",
    "legal_policy",
    updatedDoc.id,
    `تعديل مسودة ${LEGAL_DOC_META[updatedDoc.doc_type].shortLabel} - الإصدار ${updatedDoc.version}`,
    actor.name,
    actor.id,
  );

  return updatedDoc;
}

/**
 * Admin: publishes an existing draft or archived version as the current active published policy.
 */
export async function publishLegalDocumentVersion(
  documentId: string,
): Promise<LegalDocumentRecord> {
  const docs = readStoredDocuments();
  const target = docs.find((d) => d.id === documentId);

  if (!target) {
    throw new Error("تعذر العثور على الإصدار المطلوب نشره.");
  }

  const nowIso = new Date().toISOString();
  let publishedDoc: LegalDocumentRecord = {
    ...target,
    status: "published",
    is_active: true,
    published_at: nowIso,
    updated_at: nowIso,
  };

  const nextDocs = docs.map((d) => {
    if (d.id === documentId) return publishedDoc;
    if (d.doc_type === target.doc_type && d.status === "published") {
      return { ...d, status: "archived" as const, updated_at: nowIso };
    }
    return d;
  });

  writeStoredDocuments(nextDocs);

  const actor = getCurrentActor();
  await logActivity(
    actor.id,
    "LEGAL_POLICY_PUBLISH",
    "legal_policy",
    publishedDoc.id,
    `نشر وتفعيل ${LEGAL_DOC_META[publishedDoc.doc_type].shortLabel} - الإصدار ${publishedDoc.version}`,
    actor.name,
    actor.id,
  );

  return publishedDoc;
}

/**
 * Admin: enables or disables displaying a legal document to users.
 */
export async function toggleLegalDocumentActive(
  documentId: string,
  isActive: boolean,
): Promise<LegalDocumentRecord> {
  const docs = readStoredDocuments();
  const target = docs.find((d) => d.id === documentId);

  if (!target) {
    throw new Error("تعذر العثور على الإصدار المطلوب.");
  }

  const updatedDoc: LegalDocumentRecord = {
    ...target,
    is_active: isActive,
    updated_at: new Date().toISOString(),
  };

  writeStoredDocuments(
    docs.map((d) => (d.id === documentId ? updatedDoc : d)),
  );

  const actor = getCurrentActor();
  await logActivity(
    actor.id,
    "LEGAL_POLICY_TOGGLE",
    "legal_policy",
    updatedDoc.id,
    `${isActive ? "تفعيل عرض" : "إيقاف عرض"} ${LEGAL_DOC_META[updatedDoc.doc_type].shortLabel} - الإصدار ${updatedDoc.version}`,
    actor.name,
    actor.id,
  );

  return updatedDoc;
}

/**
 * Admin: returns consent count grouped by document_id.
 */
export async function fetchConsentCountsByDocument(): Promise<
  Record<string, number>
> {
  const counts: Record<string, number> = {};
  for (const row of readStoredConsents()) {
    if (!row.document_id) continue;
    counts[row.document_id] = (counts[row.document_id] || 0) + 1;
  }
  return counts;
}

/**
 * Admin: returns detailed user consent log for a specific document version.
 */
export async function fetchConsentsForDocument(
  documentId: string,
): Promise<LegalConsentWithProfile[]> {
  return readStoredConsents()
    .filter((r) => r.document_id === documentId)
    .sort(
      (a, b) =>
        new Date(b.accepted_at).getTime() - new Date(a.accepted_at).getTime(),
    )
    .map((row) => ({
      ...row,
      user_name: String(row.user_name || "مستخدم"),
      user_mobile: String(row.user_mobile || "غير مسجل"),
      user_role: String(row.user_role || "user"),
    }));
}

/**
 * Reads the authenticated user's own consent records from local storage.
 */
export async function fetchUserConsents(userId: string): Promise<{
  consents: LegalConsentRecord[];
  migrationMissing: boolean;
}> {
  if (!userId) return { consents: [], migrationMissing: false };
  const consents = readStoredConsents()
    .filter((c) => c.user_id === userId)
    .sort(
      (a, b) =>
        new Date(b.accepted_at).getTime() - new Date(a.accepted_at).getTime(),
    );
  return { consents, migrationMissing: false };
}

/**
 * Returns active published legal documents that the user has NOT yet accepted at the current version.
 */
export async function getPendingRequiredConsents(userId: string): Promise<{
  pending: LegalDocumentRecord[];
  active: ActiveLegalDocumentsBundle;
  userConsents: LegalConsentRecord[];
}> {
  const active = await fetchActiveLegalDocuments();
  const { consents } = await fetchUserConsents(userId);

  const acceptedKeys = new Set(
    consents
      .filter((c) => c.status === "accepted")
      .map((c) => `${c.doc_type}::${c.version}`),
  );

  const pending: LegalDocumentRecord[] = [];
  for (const docType of LEGAL_DOC_TYPES) {
    const doc = active[docType];
    if (doc && doc.status === "published" && doc.is_active) {
      if (!acceptedKeys.has(`${doc.doc_type}::${doc.version}`)) {
        pending.push(doc);
      }
    }
  }

  return { pending, active, userConsents: consents };
}

/**
 * Records an immutable user acceptance locally (no database table required).
 */
export async function recordUserConsent(input: {
  userId: string;
  document: LegalDocumentRecord;
  userName?: string;
  userMobile?: string;
  userRole?: string;
}): Promise<void> {
  if (!input.userId) throw new Error("معرف المستخدم غير متوفر.");
  if (!input.document?.id) throw new Error("الوثيقة القانونية غير صالحة.");

  const consents = readStoredConsents();
  const exists = consents.some(
    (c) =>
      c.user_id === input.userId &&
      c.doc_type === input.document.doc_type &&
      c.version === input.document.version,
  );
  if (exists) return;

  let resolvedName = input.userName;
  let resolvedMobile = input.userMobile;
  let resolvedRole = input.userRole;

  try {
    if ((!resolvedName || !resolvedMobile) && typeof localStorage !== "undefined") {
      const raw = localStorage.getItem("lawyerAppLastUser");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.id === input.userId) {
          resolvedName =
            resolvedName || parsed?.user_metadata?.full_name || parsed?.email;
          resolvedMobile =
            resolvedMobile || parsed?.user_metadata?.mobile_number;
        }
      }
    }
  } catch {
    // ignore
  }

  const record: LegalConsentRecord = {
    id: generateLocalId("consent"),
    user_id: input.userId,
    doc_type: input.document.doc_type,
    document_id: input.document.id,
    version: input.document.version,
    status: "accepted",
    accepted_at: new Date().toISOString(),
    user_agent:
      typeof navigator !== "undefined"
        ? navigator.userAgent.slice(0, 300)
        : null,
    user_name: resolvedName || "مستخدم",
    user_mobile: resolvedMobile || "غير مسجل",
    user_role: resolvedRole || "user",
  };

  consents.unshift(record);
  writeStoredConsents(consents);
}

export async function recordBatchUserConsents(
  userId: string,
  documents: LegalDocumentRecord[],
  meta?: { userName?: string; userMobile?: string; userRole?: string },
): Promise<void> {
  for (const doc of documents) {
    await recordUserConsent({
      userId,
      document: doc,
      userName: meta?.userName,
      userMobile: meta?.userMobile,
      userRole: meta?.userRole,
    });
  }
}
