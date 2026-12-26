import { get_service_supabase_client, get_supabase_client } from "../supabaseClient";

export interface AuditLogEntry {
  id?: string | number;
  office_id?: string;
  user_id: string;
  user_name?: string;
  action: string;
  entity_type: string;
  entity_id?: string;
  details?: string;
  created_at: string;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidUuid(value?: string | null): value is string {
  return Boolean(value && UUID_REGEX.test(String(value).trim()));
}

export const BACKUP_HISTORY_STORAGE_KEY = "backup_restore_history_logs";

function isBackupAuditAction(action: string, entityType: string): boolean {
  const act = String(action || "").toUpperCase();
  const ent = String(entityType || "").toLowerCase();
  return (
    ent === "backup" ||
    ent === "backup_restore" ||
    act.includes("BACKUP") ||
    act.includes("RESTORE")
  );
}

export async function logActivity(
  user_id: string,
  action: string,
  entity_type: string,
  entity_id: string,
  details: string,
  user_name?: string,
  office_id?: string
) {
  if (!user_id && !office_id) return;

  // Resolve office_id if not provided
  let effectiveOfficeId = office_id;
  let effectiveUserName = user_name;

  try {
    const cachedProfile = localStorage.getItem("lawyerAppLastUser");
    if (cachedProfile) {
      const parsed = JSON.parse(cachedProfile);
      if (!effectiveOfficeId) {
        effectiveOfficeId = parsed.lawyer_id || parsed.id || user_id;
      }
      if (!effectiveUserName) {
        effectiveUserName = parsed.user_metadata?.full_name || parsed.email || parsed.mobile_number || "";
      }
    }
  } catch (e) {
    // ignore
  }

  const nowIso = new Date().toISOString();
  const newLog: AuditLogEntry = {
    id: "local_" + Math.random().toString(36).substring(2, 9) + "_" + Date.now(),
    office_id: effectiveOfficeId || user_id,
    user_id: user_id || "system",
    user_name: effectiveUserName || "",
    action,
    entity_type,
    entity_id: entity_id || "",
    details: details || "",
    created_at: nowIso,
  };

  const isBackupOp = isBackupAuditAction(action, entity_type);

  // 1. Save locally to localStorage so it's always available instantly and office-isolated
  try {
    const officeStorageKey = effectiveOfficeId ? `local_audit_logs_${effectiveOfficeId}` : "local_audit_logs";
    const existingStr = localStorage.getItem(officeStorageKey);
    const existingLogs: AuditLogEntry[] = existingStr ? JSON.parse(existingStr) : [];

    // Also update generic backup key
    const genericStr = localStorage.getItem("local_audit_logs");
    const genericLogs: AuditLogEntry[] = genericStr ? JSON.parse(genericStr) : [];

    const updatedOfficeLogs = [newLog, ...existingLogs.filter(l => l.id !== newLog.id)].slice(0, 500);
    localStorage.setItem(officeStorageKey, JSON.stringify(updatedOfficeLogs));

    const updatedGenericLogs = [newLog, ...genericLogs.filter(l => l.id !== newLog.id)].slice(0, 500);
    localStorage.setItem("local_audit_logs", JSON.stringify(updatedGenericLogs));

    if (isBackupOp) {
      const dedicatedStr = localStorage.getItem(BACKUP_HISTORY_STORAGE_KEY);
      const dedicatedLogs: AuditLogEntry[] = dedicatedStr ? JSON.parse(dedicatedStr) : [];
      const updatedDedicated = [newLog, ...dedicatedLogs.filter(l => l.id !== newLog.id)].slice(0, 5000);
      localStorage.setItem(BACKUP_HISTORY_STORAGE_KEY, JSON.stringify(updatedDedicated));
    }
  } catch (e) {
    console.error("Failed to save local audit log:", e);
  }

  if (isBackupOp && typeof window !== "undefined") {
    try {
      window.dispatchEvent(new CustomEvent("app:backup_history_updated"));
    } catch {
      // ignore
    }
  }

  // 2. Insert into Supabase audit_logs table with valid UUIDs and bounded timeout
  const supabase = get_service_supabase_client() || get_supabase_client();
  if (!supabase) return;

  const dbPayload: Record<string, any> = {
    user_id: isValidUuid(user_id)
      ? user_id
      : isValidUuid(effectiveOfficeId)
        ? effectiveOfficeId
        : "00000000-0000-0000-0000-000000000000",
    user_name: effectiveUserName || undefined,
    action,
    entity_type,
    entity_id: entity_id || undefined,
    details: details || undefined,
    created_at: nowIso,
  };
  if (isValidUuid(effectiveOfficeId)) {
    dbPayload.office_id = effectiveOfficeId;
  }

  const supabaseUrl: string | undefined = (supabase as any)?.supabaseUrl;
  const supabaseKey: string | undefined = (supabase as any)?.supabaseKey;

  try {
    if (supabaseUrl && supabaseKey && typeof fetch === "function") {
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = setTimeout(() => {
        try {
          controller?.abort();
        } catch {
          // ignore
        }
      }, 6000);

      try {
        const endpoint = `${supabaseUrl.replace(/\/$/, "")}/rest/v1/audit_logs`;
        let res = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            Prefer: "return=minimal",
            apikey: supabaseKey,
            Authorization: `Bearer ${supabaseKey}`,
          },
          body: JSON.stringify(dbPayload),
          signal: controller?.signal,
        });

        if (!res.ok && (res.status === 400 || res.status === 422) && dbPayload.office_id) {
          const { office_id: _omit, ...payloadWithoutOffice } = dbPayload;
          res = await fetch(endpoint, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json",
              Prefer: "return=minimal",
              apikey: supabaseKey,
              Authorization: `Bearer ${supabaseKey}`,
            },
            body: JSON.stringify(payloadWithoutOffice),
            signal: controller?.signal,
          });
        }
        return;
      } finally {
        clearTimeout(timer);
      }
    }

    const { error } = await Promise.race([
      supabase.from("audit_logs").insert([dbPayload]),
      new Promise<{ error: any }>((_, reject) =>
        setTimeout(() => reject(new Error("audit_insert_timeout")), 6000),
      ),
    ]);
    if (error && dbPayload.office_id) {
      const { office_id: _omit, ...payloadWithoutOffice } = dbPayload;
      await Promise.race([
        supabase.from("audit_logs").insert([payloadWithoutOffice]),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error("audit_insert_timeout")), 4000),
        ),
      ]);
    }
  } catch (err) {
    // Supabase table might not exist, timed out, or network is offline; local log is safely stored
  }
}
