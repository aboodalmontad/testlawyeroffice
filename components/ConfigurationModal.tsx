import * as React from "react";
import {
  ClipboardDocumentCheckIcon,
  ClipboardDocumentIcon,
  ServerIcon,
  ExclamationTriangleIcon,
} from "./icons";

const CopyButton: React.FC<{ textToCopy: string }> = ({ textToCopy }) => {
  const [copied, setCopied] = React.useState(false);
  const handleCopy = () => {
    navigator.clipboard.writeText(textToCopy).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };
  return (
    <button
      type="button"
      onClick={handleCopy}
      className="flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded transition-colors shadow-sm"
      title="نسخ الكود"
    >
      {copied ? (
        <ClipboardDocumentCheckIcon className="w-4 h-4 text-white" />
      ) : (
        <ClipboardDocumentIcon className="w-4 h-4" />
      )}
      {copied ? "تم النسخ!" : "نسخ كود SQL الشامل"}
    </button>
  );
};

const unifiedScript = `
-- =================================================================
-- السكربت الشامل النهائي لإصلاح تعليق التحميل وفقدان أسماء المستخدمين
-- =================================================================

-- 1. تفعيل الإضافات
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 2. إعداد جدول الملفات الشخصية (Profiles) مع تحسين الهيكل
CREATE TABLE IF NOT EXISTS public.profiles (
    id uuid NOT NULL PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name text,
    mobile_number text,
    is_approved boolean DEFAULT true, -- تغيير الافتراضي للموافقة لتسهيل الدخول
    is_active boolean DEFAULT true,
    mobile_verified boolean DEFAULT true, -- تفعيل تلقائي لتجاوز تعليق OTP
    trial_used boolean DEFAULT false, -- هل تم استهلاك فترة الـ 45 يوماً التجريبية التلقائية
    otp_code text,
    otp_expires_at timestamptz,
    subscription_start_date date DEFAULT CURRENT_DATE,
    subscription_end_date date DEFAULT (CURRENT_DATE + interval '1 year'),
    role text DEFAULT 'user',
    lawyer_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    permissions jsonb DEFAULT '{}',
    created_at timestamptz DEFAULT now(),
    updated_at timestamptz DEFAULT now()
);

-- 3. سد الفجوات: إنشاء بروفايل لأي مستخدم مسجل حالياً وليس له بيانات
INSERT INTO public.profiles (id, full_name, mobile_number, role, lawyer_id, is_approved, is_active, mobile_verified, permissions, subscription_start_date, subscription_end_date)
SELECT 
    au.id, 
    COALESCE(NULLIF(btrim(au.raw_user_meta_data->>'full_name'), ''), 'مستخدم جديد'), 
    COALESCE(
        NULLIF(regexp_replace(COALESCE(au.raw_user_meta_data->>'mobile_number', ''), '[^0-9]', '', 'g'), ''),
        ''
    ),
    CASE
        WHEN lower(COALESCE(au.email, '')) IN ('nahwiabdo@gmail.com', 'avocat.nahwi@gmail.com', 'sy963958932922@email.com') THEN 'admin'
        ELSE 'user'
    END,
    COALESCE(
        CASE
            WHEN COALESCE(au.raw_user_meta_data->>'lawyer_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            THEN (au.raw_user_meta_data->>'lawyer_id')::uuid
            ELSE NULL
        END,
        (
            SELECT lp.id FROM public.profiles lp
            WHERE lp.lawyer_id IS NULL
              AND right(regexp_replace(COALESCE(lp.mobile_number, ''), '[^0-9]', '', 'g'), 9) = right(regexp_replace(COALESCE(au.raw_user_meta_data->>'lawyer_mobile_number', ''), '[^0-9]', '', 'g'), 9)
              AND length(regexp_replace(COALESCE(au.raw_user_meta_data->>'lawyer_mobile_number', ''), '[^0-9]', '', 'g')) >= 9
            LIMIT 1
        )
    ),
    CASE
        WHEN lower(COALESCE(au.email, '')) IN ('nahwiabdo@gmail.com', 'avocat.nahwi@gmail.com', 'sy963958932922@email.com') THEN true
        ELSE false
    END,
    true,
    CASE
        WHEN lower(COALESCE(au.email, '')) IN ('nahwiabdo@gmail.com', 'avocat.nahwi@gmail.com', 'sy963958932922@email.com') THEN true
        WHEN COALESCE(au.raw_user_meta_data->>'lawyer_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN true
        WHEN COALESCE(au.raw_user_meta_data->>'lawyer_mobile_number', '') <> '' THEN true
        ELSE false
    END,
    CASE
        WHEN COALESCE(au.raw_user_meta_data->>'lawyer_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          OR COALESCE(au.raw_user_meta_data->>'lawyer_mobile_number', '') <> ''
        THEN '{"office_approved": false}'::jsonb
        ELSE NULL
    END,
    CURRENT_DATE,
    (CURRENT_DATE + interval '45 days')::date
FROM auth.users au
WHERE au.id NOT IN (SELECT id FROM public.profiles)
ON CONFLICT (id) DO UPDATE SET updated_at = now();

-- 4. إصلاح الدوال الأساسية (استخدام plpgsql و SECURITY DEFINER لمنع التكرار اللانهائي)
CREATE OR REPLACE FUNCTION public.is_admin() RETURNS boolean AS $$
BEGIN
    RETURN EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.get_data_owner_id() RETURNS uuid AS $$
BEGIN
    RETURN (SELECT COALESCE(lawyer_id, id) FROM public.profiles WHERE id = auth.uid());
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.get_my_lawyer_id() RETURNS uuid AS $$
BEGIN
    RETURN (SELECT lawyer_id FROM public.profiles WHERE id = auth.uid());
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.get_my_permissions() RETURNS jsonb AS $$
BEGIN
    RETURN COALESCE((SELECT permissions FROM public.profiles WHERE id = auth.uid()), '{}'::jsonb);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.is_assistant_user() RETURNS boolean AS $$
BEGIN
    RETURN EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = auth.uid() AND lawyer_id IS NOT NULL AND role <> 'admin'
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.is_approved_office_member() RETURNS boolean AS $$
BEGIN
    RETURN EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = auth.uid()
          AND (
              role = 'admin'
              OR (COALESCE(is_approved, false) = true AND COALESCE(is_active, true) = true)
          )
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.can_assistant_access_office() RETURNS boolean AS $$
DECLARE
    perms jsonb;
    has_any boolean := false;
BEGIN
    IF public.is_admin() THEN
        RETURN true;
    END IF;
    IF NOT public.is_approved_office_member() THEN
        RETURN false;
    END IF;
    IF NOT public.is_assistant_user() THEN
        RETURN true;
    END IF;
    perms := public.get_my_permissions();
    IF perms ? 'permissions' AND jsonb_typeof(perms->'permissions') = 'object' THEN
        perms := perms->'permissions';
    END IF;
    IF perms IS NULL OR jsonb_typeof(perms) <> 'object' OR perms = '{}'::jsonb THEN
        RETURN false;
    END IF;
    IF COALESCE((perms ->> 'office_approved')::boolean, true) = false THEN
        RETURN false;
    END IF;
    SELECT EXISTS (
        SELECT 1
        FROM jsonb_each_text(perms) AS kv(k, v)
        WHERE kv.k LIKE 'can\_%' ESCAPE '\' AND lower(COALESCE(kv.v, 'false')) = 'true'
    ) INTO has_any;
    RETURN has_any;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.has_assistant_permission(perm_key text, default_val boolean DEFAULT false) RETURNS boolean AS $$
DECLARE
    perms jsonb;
BEGIN
    IF NOT public.can_assistant_access_office() THEN
        RETURN false;
    END IF;
    IF NOT public.is_assistant_user() THEN
        RETURN true;
    END IF;
    perms := public.get_my_permissions();
    IF perms ? 'permissions' AND jsonb_typeof(perms->'permissions') = 'object' THEN
        perms := perms->'permissions';
    END IF;
    IF perms IS NULL OR jsonb_typeof(perms) <> 'object' OR perms = '{}'::jsonb THEN
        RETURN false;
    END IF;
    IF perms ? perm_key THEN
        RETURN COALESCE((perms ->> perm_key)::boolean, false);
    END IF;
    RETURN default_val;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.is_only_assigned_restricted() RETURNS boolean AS $$
DECLARE
    perms jsonb;
BEGIN
    IF NOT public.is_assistant_user() THEN
        RETURN false;
    END IF;
    perms := public.get_my_permissions();
    IF perms ? 'permissions' AND jsonb_typeof(perms->'permissions') = 'object' THEN
        perms := perms->'permissions';
    END IF;
    RETURN COALESCE((perms ->> 'only_assigned_tasks_and_sessions')::boolean, false);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.is_assigned_to_current_user(target_assignee text) RETURNS boolean AS $$
DECLARE
    my_name text;
    norm_target text;
BEGIN
    SELECT btrim(regexp_replace(COALESCE(full_name, ''), '\s+', ' ', 'g'))
    INTO my_name
    FROM public.profiles WHERE id = auth.uid();

    norm_target := btrim(regexp_replace(COALESCE(target_assignee, ''), '\s+', ' ', 'g'));
    IF norm_target = '' OR norm_target IN ('بدون تخصيص', 'الجميع') THEN
        RETURN false;
    END IF;
    IF my_name IS NULL OR my_name = '' THEN
        RETURN false;
    END IF;
    RETURN lower(norm_target) = lower(my_name) OR norm_target = auth.uid()::text;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 5. إعادة بناء الجداول التشغيلية (في حال نقصها)
CREATE TABLE IF NOT EXISTS public.clients (id text PRIMARY KEY, user_id uuid NOT NULL, name text NOT NULL, contact_info text, updated_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS public.cases (id text PRIMARY KEY, user_id uuid NOT NULL, client_id text NOT NULL, subject text NOT NULL, client_name text, opponent_name text, fee_agreement text, status text DEFAULT 'active', updated_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS public.stages (id text PRIMARY KEY, user_id uuid NOT NULL, case_id text NOT NULL, court text NOT NULL, case_number text, stage_year integer, previous_stage_id text, first_session_date timestamptz, decision_date timestamptz, decision_number text, decision_summary text, decision_notes text, updated_at timestamptz DEFAULT now());
ALTER TABLE public.stages ADD COLUMN IF NOT EXISTS stage_year integer;
ALTER TABLE public.stages ADD COLUMN IF NOT EXISTS previous_stage_id text;
CREATE TABLE IF NOT EXISTS public.sessions (id text PRIMARY KEY, user_id uuid NOT NULL, stage_id text NOT NULL, court text, case_number text, date timestamptz NOT NULL, client_name text, opponent_name text, postponement_reason text, next_postponement_reason text, is_postponed boolean DEFAULT false, next_session_date timestamptz, assignee text, stage_decision_date timestamptz, updated_at timestamptz DEFAULT now());
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS stage_decision_date timestamptz;
CREATE TABLE IF NOT EXISTS public.admin_tasks (id text PRIMARY KEY, user_id uuid NOT NULL, task text NOT NULL, due_date timestamptz NOT NULL, completed boolean DEFAULT false, importance text DEFAULT 'normal', assignee text, location text, image_url text, order_index integer, updated_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS public.appointments (id text PRIMARY KEY, user_id uuid NOT NULL, title text NOT NULL, "time" text, date timestamptz NOT NULL, importance text, notified boolean, reminder_time_in_minutes integer, assignee text, completed boolean DEFAULT false, updated_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS public.accounting_entries (id text PRIMARY KEY, user_id uuid NOT NULL, type text NOT NULL, amount real NOT NULL, date timestamptz NOT NULL, description text, client_id text, case_id text, client_name text, updated_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS public.sync_deletions (id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, table_name text NOT NULL, record_id text NOT NULL, user_id uuid NOT NULL, deleted_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS public.assistants (name text, user_id uuid NOT NULL, updated_at timestamptz DEFAULT now());
ALTER TABLE public.assistants DROP CONSTRAINT IF EXISTS assistants_pkey CASCADE;
ALTER TABLE public.assistants ADD PRIMARY KEY (name, user_id);
CREATE TABLE IF NOT EXISTS public.invoices (id text PRIMARY KEY, user_id uuid NOT NULL, client_id text, client_name text, case_id text, case_subject text, issue_date timestamptz, due_date timestamptz, tax_rate real, discount real, status text, notes text, updated_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS public.invoice_items (id text PRIMARY KEY, user_id uuid NOT NULL, invoice_id text, description text, amount real, updated_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS public.case_documents (id text PRIMARY KEY, user_id uuid NOT NULL, case_id text, name text, type text, size integer, added_at timestamptz, storage_path text, updated_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS public.site_finances (id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, user_id uuid, type text, payment_date timestamptz, amount real, description text, payment_method text, category text, profile_full_name text, updated_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS public.audit_logs (id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, office_id uuid DEFAULT public.get_data_owner_id(), user_id uuid NOT NULL, user_name text, action text NOT NULL, entity_type text NOT NULL, entity_id text, details text, created_at timestamptz DEFAULT now());
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS office_id uuid DEFAULT public.get_data_owner_id();
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS user_name text;
CREATE INDEX IF NOT EXISTS idx_audit_logs_office_id ON public.audit_logs (office_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON public.audit_logs (created_at DESC);

-- 5.1 مزامنة المساعدين المقبولين في المكتب مع قائمة المساعدين المنسدلة ومنع تجاوز مراحل التفعيل
CREATE OR REPLACE FUNCTION public.sync_assistant_profile_to_dropdown() RETURNS trigger AS $$
DECLARE
    clean_name text;
    perms jsonb;
    has_any boolean := false;
BEGIN
    IF NEW.lawyer_id IS NOT NULL
       AND COALESCE(NEW.role, 'user') <> 'admin'
       AND COALESCE(NEW.is_approved, false) = true
       AND COALESCE(NEW.is_active, true) = true THEN
        perms := NEW.permissions;
        IF perms IS NOT NULL AND jsonb_typeof(perms) = 'object' THEN
            IF perms ? 'permissions' AND jsonb_typeof(perms->'permissions') = 'object' THEN
                perms := perms->'permissions';
            END IF;
            IF COALESCE((perms ->> 'office_approved')::boolean, true) = true THEN
                SELECT EXISTS (
                    SELECT 1
                    FROM jsonb_each_text(perms) AS kv(k, v)
                    WHERE kv.k LIKE 'can\_%' ESCAPE '\' AND lower(COALESCE(kv.v, 'false')) = 'true'
                ) INTO has_any;
                IF has_any THEN
                    clean_name := btrim(regexp_replace(COALESCE(NEW.full_name, ''), '\s+', ' ', 'g'));
                    IF clean_name <> '' AND clean_name <> 'بدون تخصيص' THEN
                        INSERT INTO public.assistants (name, user_id, updated_at)
                        VALUES (clean_name, NEW.lawyer_id, now())
                        ON CONFLICT (name, user_id) DO UPDATE SET updated_at = EXCLUDED.updated_at;
                    END IF;
                END IF;
            END IF;
        END IF;
    END IF;
    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS on_assistant_profile_sync_dropdown ON public.profiles;
CREATE TRIGGER on_assistant_profile_sync_dropdown
    AFTER INSERT OR UPDATE OF full_name, lawyer_id, is_approved, is_active, permissions ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.sync_assistant_profile_to_dropdown();

INSERT INTO public.assistants (name, user_id, updated_at)
SELECT DISTINCT btrim(regexp_replace(COALESCE(p.full_name, ''), '\s+', ' ', 'g')), p.lawyer_id, now()
FROM public.profiles p
WHERE p.lawyer_id IS NOT NULL
  AND COALESCE(p.role, 'user') <> 'admin'
  AND COALESCE(p.is_approved, false) = true
  AND COALESCE(p.is_active, true) = true
  AND btrim(COALESCE(p.full_name, '')) <> ''
  AND btrim(COALESCE(p.full_name, '')) <> 'بدون تخصيص'
  AND p.permissions IS NOT NULL
  AND jsonb_typeof(p.permissions) = 'object'
  AND COALESCE(((CASE WHEN p.permissions ? 'permissions' THEN p.permissions->'permissions' ELSE p.permissions END) ->> 'office_approved')::boolean, true) = true
  AND EXISTS (
      SELECT 1
      FROM jsonb_each_text(CASE WHEN p.permissions ? 'permissions' THEN p.permissions->'permissions' ELSE p.permissions END) AS kv(k, v)
      WHERE kv.k LIKE 'can\_%' ESCAPE '\' AND lower(COALESCE(kv.v, 'false')) = 'true'
  )
ON CONFLICT (name, user_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.protect_assistant_privilege_fields() RETURNS trigger AS $$
BEGIN
    IF current_user IN ('postgres', 'supabase_admin')
       OR current_setting('role', true) = 'service_role'
       OR public.is_admin() THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW.lawyer_id IS NOT NULL THEN
            NEW.is_approved := false;
            NEW.role := 'user';
            NEW.permissions := '{"office_approved": false}'::jsonb;
        ELSIF NEW.role = 'admin' THEN
            NEW.role := 'user';
        END IF;
        RETURN NEW;
    END IF;

    IF OLD.lawyer_id IS NOT NULL AND auth.uid() <> OLD.lawyer_id THEN
        IF NEW.is_approved IS DISTINCT FROM OLD.is_approved
           OR NEW.is_active IS DISTINCT FROM OLD.is_active
           OR NEW.role IS DISTINCT FROM OLD.role
           OR NEW.lawyer_id IS DISTINCT FROM OLD.lawyer_id
           OR NEW.permissions IS DISTINCT FROM OLD.permissions THEN
            RAISE EXCEPTION 'غير مصرح للمساعد بتعديل حالة الموافقة أو الصلاحيات.';
        END IF;
    END IF;

    IF OLD.lawyer_id IS NOT NULL THEN
        IF NEW.is_approved IS DISTINCT FROM OLD.is_approved THEN
            RAISE EXCEPTION 'تفعيل حساب المساعد على المنصة يتم حصراً من إدارة المنصة.';
        END IF;
        IF NEW.lawyer_id IS NOT NULL
           AND NOT COALESCE(OLD.is_approved, false)
           AND (
               NEW.permissions IS DISTINCT FROM OLD.permissions
               OR COALESCE(NEW.is_active, true) IS DISTINCT FROM COALESCE(OLD.is_active, true)
           ) THEN
            RAISE EXCEPTION 'يجب تفعيل حساب المساعد من إدارة المنصة أولاً قبل قبوله في المكتب أو منحه الصلاحيات.';
        END IF;
    END IF;

    IF NEW.role IS DISTINCT FROM OLD.role AND NEW.role = 'admin' THEN
        RAISE EXCEPTION 'غير مصرح بترقية الحساب إلى مدير عام.';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS protect_profile_privileges_trigger ON public.profiles;
CREATE TRIGGER protect_profile_privileges_trigger
    BEFORE INSERT OR UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.protect_assistant_privilege_fields();

-- 5.2 الإنشاء التلقائي للملف الشخصي عند التسجيل + دالة آمنة لإكمال التسجيل إذا لم تتوفر جلسة فورية
CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger AS $$
DECLARE
    meta_lawyer_id uuid;
    raw_mobile text;
    raw_lawyer_mobile text;
    lawyer_sub_end date;
    is_admin_email boolean;
BEGIN
    is_admin_email := lower(COALESCE(NEW.email, '')) IN ('nahwiabdo@gmail.com', 'avocat.nahwi@gmail.com', 'sy963958932922@email.com');

    BEGIN
        IF COALESCE(NEW.raw_user_meta_data->>'lawyer_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            meta_lawyer_id := (NEW.raw_user_meta_data->>'lawyer_id')::uuid;
        END IF;
    EXCEPTION WHEN OTHERS THEN
        meta_lawyer_id := NULL;
    END;

    raw_lawyer_mobile := regexp_replace(COALESCE(NEW.raw_user_meta_data->>'lawyer_mobile_number', ''), '[^0-9]', '', 'g');
    IF meta_lawyer_id IS NULL AND length(raw_lawyer_mobile) >= 9 THEN
        SELECT p.id INTO meta_lawyer_id
        FROM public.profiles p
        WHERE p.lawyer_id IS NULL
          AND right(regexp_replace(COALESCE(p.mobile_number, ''), '[^0-9]', '', 'g'), 9) = right(raw_lawyer_mobile, 9)
        LIMIT 1;
    END IF;

    IF meta_lawyer_id IS NOT NULL THEN
        SELECT p.subscription_end_date::date INTO lawyer_sub_end
        FROM public.profiles p
        WHERE p.id = meta_lawyer_id AND p.lawyer_id IS NULL
        LIMIT 1;
        IF NOT FOUND THEN
            meta_lawyer_id := NULL;
        END IF;
    END IF;

    raw_mobile := regexp_replace(COALESCE(NEW.raw_user_meta_data->>'mobile_number', ''), '[^0-9]', '', 'g');
    IF length(raw_mobile) >= 9 AND left(right(raw_mobile, 9), 1) = '9' THEN
        raw_mobile := '0' || right(raw_mobile, 9);
    ELSE
        raw_mobile := COALESCE(NULLIF(btrim(NEW.raw_user_meta_data->>'mobile_number'), ''), '');
    END IF;

    INSERT INTO public.profiles (
        id,
        full_name,
        mobile_number,
        role,
        lawyer_id,
        is_approved,
        is_active,
        mobile_verified,
        trial_used,
        permissions,
        subscription_start_date,
        subscription_end_date
    )
    VALUES (
        NEW.id,
        COALESCE(NULLIF(btrim(NEW.raw_user_meta_data->>'full_name'), ''), 'مستخدم جديد'),
        raw_mobile,
        CASE WHEN is_admin_email THEN 'admin' ELSE 'user' END,
        meta_lawyer_id,
        CASE WHEN is_admin_email THEN true ELSE false END,
        true,
        CASE WHEN is_admin_email OR meta_lawyer_id IS NOT NULL THEN true ELSE false END,
        false,
        CASE WHEN meta_lawyer_id IS NOT NULL THEN '{"office_approved": false}'::jsonb ELSE NULL END,
        CURRENT_DATE,
        COALESCE(lawyer_sub_end, (CURRENT_DATE + interval '45 days')::date)
    )
    ON CONFLICT (id) DO NOTHING;

    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

CREATE OR REPLACE FUNCTION public.register_pending_profile(
    target_user_id uuid,
    expected_email text,
    p_full_name text,
    p_mobile_number text,
    p_lawyer_id uuid DEFAULT NULL
) RETURNS jsonb AS $$
DECLARE
    auth_rec RECORD;
    resolved_lawyer_id uuid;
    lawyer_sub_end date;
    is_admin_email boolean;
    clean_name text;
    clean_mobile text;
BEGIN
    SELECT id, email, created_at, raw_user_meta_data
    INTO auth_rec
    FROM auth.users
    WHERE id = target_user_id;

    IF NOT FOUND OR lower(COALESCE(auth_rec.email, '')) <> lower(btrim(COALESCE(expected_email, ''))) THEN
        RAISE EXCEPTION 'بيانات الحساب غير متطابقة.';
    END IF;

    IF auth.uid() IS DISTINCT FROM target_user_id
       AND auth_rec.created_at < (now() - interval '15 minutes') THEN
        RAISE EXCEPTION 'انتهت مهلة إكمال التسجيل التلقائي لهذا الحساب.';
    END IF;

    is_admin_email := lower(COALESCE(auth_rec.email, '')) IN ('nahwiabdo@gmail.com', 'avocat.nahwi@gmail.com', 'sy963958932922@email.com');
    clean_name := COALESCE(NULLIF(btrim(p_full_name), ''), NULLIF(btrim(auth_rec.raw_user_meta_data->>'full_name'), ''), 'مستخدم جديد');
    clean_mobile := COALESCE(NULLIF(btrim(p_mobile_number), ''), NULLIF(btrim(auth_rec.raw_user_meta_data->>'mobile_number'), ''), '');

    resolved_lawyer_id := p_lawyer_id;
    IF resolved_lawyer_id IS NULL AND COALESCE(auth_rec.raw_user_meta_data->>'lawyer_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        resolved_lawyer_id := (auth_rec.raw_user_meta_data->>'lawyer_id')::uuid;
    END IF;

    IF resolved_lawyer_id IS NOT NULL THEN
        SELECT p.subscription_end_date::date INTO lawyer_sub_end
        FROM public.profiles p
        WHERE p.id = resolved_lawyer_id AND p.lawyer_id IS NULL
        LIMIT 1;
        IF NOT FOUND THEN
            resolved_lawyer_id := NULL;
        END IF;
    END IF;

    INSERT INTO public.profiles (
        id,
        full_name,
        mobile_number,
        role,
        lawyer_id,
        is_approved,
        is_active,
        mobile_verified,
        trial_used,
        permissions,
        subscription_start_date,
        subscription_end_date
    )
    VALUES (
        target_user_id,
        clean_name,
        clean_mobile,
        CASE WHEN is_admin_email THEN 'admin' ELSE 'user' END,
        resolved_lawyer_id,
        CASE WHEN is_admin_email THEN true ELSE false END,
        true,
        CASE WHEN is_admin_email OR resolved_lawyer_id IS NOT NULL THEN true ELSE false END,
        false,
        CASE WHEN resolved_lawyer_id IS NOT NULL THEN '{"office_approved": false}'::jsonb ELSE NULL END,
        CURRENT_DATE,
        COALESCE(lawyer_sub_end, (CURRENT_DATE + interval '45 days')::date)
    )
    ON CONFLICT (id) DO UPDATE SET
        full_name = COALESCE(NULLIF(btrim(EXCLUDED.full_name), ''), public.profiles.full_name),
        mobile_number = COALESCE(NULLIF(btrim(EXCLUDED.mobile_number), ''), public.profiles.mobile_number),
        lawyer_id = CASE
            WHEN COALESCE(public.profiles.is_approved, false) = false AND public.profiles.lawyer_id IS NULL
            THEN EXCLUDED.lawyer_id
            ELSE public.profiles.lawyer_id
        END,
        permissions = CASE
            WHEN COALESCE(public.profiles.is_approved, false) = false AND public.profiles.permissions IS NULL AND EXCLUDED.lawyer_id IS NOT NULL
            THEN '{"office_approved": false}'::jsonb
            ELSE public.profiles.permissions
        END,
        updated_at = now();

    RETURN jsonb_build_object('success', true, 'id', target_user_id, 'lawyer_id', resolved_lawyer_id);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth;

GRANT EXECUTE ON FUNCTION public.register_pending_profile(uuid, text, text, text, uuid) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.delete_user(user_id_to_delete uuid)
RETURNS jsonb AS $$
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'غير مصرح لك بحذف المستخدمين. يتطلب صلاحية مدير المنصة.';
    END IF;

    DELETE FROM public.profiles WHERE id = user_id_to_delete;

    BEGIN
        DELETE FROM auth.users WHERE id = user_id_to_delete;
    EXCEPTION WHEN OTHERS THEN
        NULL;
    END;

    RETURN jsonb_build_object('success', true);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth;

GRANT EXECUTE ON FUNCTION public.delete_user(uuid) TO authenticated;

-- 6. إنشاء عرض للملفات الشخصية العامة (للمساعدين للبحث عن محامين)
CREATE OR REPLACE VIEW public.public_profiles_view AS
SELECT id, full_name, mobile_number, role, lawyer_id, subscription_end_date
FROM public.profiles
WHERE (role = 'admin' OR is_approved = true) AND lawyer_id IS NULL;

GRANT SELECT ON public.public_profiles_view TO anon, authenticated;

-- 7. تفعيل الـ RLS وإصلاح سياسات الوصول (مع فرض موافقة المدير وصلاحيات المساعدين وتقييد المهام والجلسات الموكلة)
DO $$
DECLARE
    t text;
    tables text[] := ARRAY['clients', 'cases', 'stages', 'sessions', 'admin_tasks', 'appointments', 'accounting_entries', 'assistants', 'invoices', 'invoice_items', 'case_documents', 'site_finances'];
BEGIN
    FOR t IN SELECT unnest(tables) LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('DROP POLICY IF EXISTS "Access Own Office Data" ON public.%I', t);
        EXECUTE format('DROP POLICY IF EXISTS "Scoped Read Policy" ON public.%I', t);
        EXECUTE format('DROP POLICY IF EXISTS "Scoped Write Policy" ON public.%I', t);
    END LOOP;
END $$;

-- السياسة العامة لبقية الجداول التشغيلية (تتطلب موافقة المدير ووجود صلاحيات للمساعد)
DO $$
DECLARE
    t text;
    base_tables text[] := ARRAY['appointments', 'accounting_entries', 'assistants', 'invoices', 'invoice_items', 'case_documents', 'site_finances'];
BEGIN
    FOR t IN SELECT unnest(base_tables) LOOP
        EXECUTE format('CREATE POLICY "Access Own Office Data" ON public.%I FOR ALL USING ((user_id = public.get_data_owner_id() AND public.can_assistant_access_office()) OR public.is_admin()) WITH CHECK ((user_id = public.get_data_owner_id() AND public.can_assistant_access_office()) OR public.is_admin())', t);
    END LOOP;
END $$;

-- سياسات الموكلين والقضايا والمراحل (تغلق افتراضياً للمساعد غير المعتمد ولا تُمنح تلقائياً عند إسناد مهمة أو جلسة)
CREATE POLICY "Scoped Read Policy" ON public.clients FOR SELECT USING (
    public.is_admin() OR (user_id = public.get_data_owner_id() AND public.has_assistant_permission('can_view_clients', false))
);
CREATE POLICY "Scoped Write Policy" ON public.clients FOR ALL USING (
    public.is_admin() OR (user_id = public.get_data_owner_id() AND public.has_assistant_permission('can_view_clients', false))
) WITH CHECK (
    public.is_admin() OR (user_id = public.get_data_owner_id() AND public.has_assistant_permission('can_view_clients', false))
);

CREATE POLICY "Scoped Read Policy" ON public.cases FOR SELECT USING (
    public.is_admin() OR (user_id = public.get_data_owner_id() AND public.has_assistant_permission('can_view_clients', false) AND public.has_assistant_permission('can_view_cases', false))
);
CREATE POLICY "Scoped Write Policy" ON public.cases FOR ALL USING (
    public.is_admin() OR (user_id = public.get_data_owner_id() AND public.has_assistant_permission('can_view_clients', false) AND public.has_assistant_permission('can_view_cases', false))
) WITH CHECK (
    public.is_admin() OR (user_id = public.get_data_owner_id() AND public.has_assistant_permission('can_view_clients', false) AND public.has_assistant_permission('can_view_cases', false))
);

CREATE POLICY "Scoped Read Policy" ON public.stages FOR SELECT USING (
    public.is_admin() OR (user_id = public.get_data_owner_id() AND public.has_assistant_permission('can_view_clients', false) AND public.has_assistant_permission('can_view_cases', false))
);
CREATE POLICY "Scoped Write Policy" ON public.stages FOR ALL USING (
    public.is_admin() OR (user_id = public.get_data_owner_id() AND public.has_assistant_permission('can_view_clients', false) AND public.has_assistant_permission('can_view_cases', false))
) WITH CHECK (
    public.is_admin() OR (user_id = public.get_data_owner_id() AND public.has_assistant_permission('can_view_clients', false) AND public.has_assistant_permission('can_view_cases', false))
);

-- سياسات المهام الإدارية (تطبق موافقة المدير + صلاحية العرض + تقييد المهام الموكلة فقط)
CREATE POLICY "Scoped Read Policy" ON public.admin_tasks FOR SELECT USING (
    public.is_admin() OR (
        user_id = public.get_data_owner_id()
        AND public.has_assistant_permission('can_view_admin_tasks', false)
        AND (NOT public.is_only_assigned_restricted() OR public.is_assigned_to_current_user(assignee))
    )
);
CREATE POLICY "Scoped Write Policy" ON public.admin_tasks FOR INSERT WITH CHECK (
    public.is_admin() OR (
        user_id = public.get_data_owner_id()
        AND public.has_assistant_permission('can_add_admin_task', false)
        AND (NOT public.is_only_assigned_restricted() OR public.is_assigned_to_current_user(assignee))
    )
);
DROP POLICY IF EXISTS "Scoped Update Policy" ON public.admin_tasks;
CREATE POLICY "Scoped Update Policy" ON public.admin_tasks FOR UPDATE USING (
    public.is_admin() OR (
        user_id = public.get_data_owner_id()
        AND public.has_assistant_permission('can_view_admin_tasks', false)
        AND (NOT public.is_only_assigned_restricted() OR public.is_assigned_to_current_user(assignee))
    )
) WITH CHECK (
    public.is_admin() OR (
        user_id = public.get_data_owner_id()
        AND public.has_assistant_permission('can_view_admin_tasks', false)
        AND (NOT public.is_only_assigned_restricted() OR public.is_assigned_to_current_user(assignee))
    )
);
DROP POLICY IF EXISTS "Scoped Delete Policy" ON public.admin_tasks;
CREATE POLICY "Scoped Delete Policy" ON public.admin_tasks FOR DELETE USING (
    public.is_admin() OR (
        user_id = public.get_data_owner_id()
        AND public.has_assistant_permission('can_delete_admin_task', false)
        AND (NOT public.is_only_assigned_restricted() OR public.is_assigned_to_current_user(assignee))
    )
);

-- سياسات الجلسات (تطبق موافقة المدير + صلاحية العرض + تقييد الجلسات الموكلة فقط)
CREATE POLICY "Scoped Read Policy" ON public.sessions FOR SELECT USING (
    public.is_admin() OR (
        user_id = public.get_data_owner_id()
        AND public.has_assistant_permission('can_view_sessions', false)
        AND (NOT public.is_only_assigned_restricted() OR public.is_assigned_to_current_user(assignee))
    )
);
CREATE POLICY "Scoped Write Policy" ON public.sessions FOR INSERT WITH CHECK (
    public.is_admin() OR (
        user_id = public.get_data_owner_id()
        AND (
            public.has_assistant_permission('can_add_session', false)
            OR public.has_assistant_permission('can_postpone_session', false)
        )
        AND (NOT public.is_only_assigned_restricted() OR public.is_assigned_to_current_user(assignee))
    )
);
DROP POLICY IF EXISTS "Scoped Update Policy" ON public.sessions;
CREATE POLICY "Scoped Update Policy" ON public.sessions FOR UPDATE USING (
    public.is_admin() OR (
        user_id = public.get_data_owner_id()
        AND (
            public.has_assistant_permission('can_view_sessions', false)
            OR public.has_assistant_permission('can_postpone_session', false)
        )
        AND (NOT public.is_only_assigned_restricted() OR public.is_assigned_to_current_user(assignee))
    )
) WITH CHECK (
    public.is_admin() OR (
        user_id = public.get_data_owner_id()
        AND (
            public.has_assistant_permission('can_view_sessions', false)
            OR public.has_assistant_permission('can_postpone_session', false)
        )
        AND (NOT public.is_only_assigned_restricted() OR public.is_assigned_to_current_user(assignee))
    )
);
DROP POLICY IF EXISTS "Scoped Delete Policy" ON public.sessions;
CREATE POLICY "Scoped Delete Policy" ON public.sessions FOR DELETE USING (
    public.is_admin() OR (
        user_id = public.get_data_owner_id()
        AND public.has_assistant_permission('can_delete_session', false)
        AND (NOT public.is_only_assigned_restricted() OR public.is_assigned_to_current_user(assignee))
    )
);

-- تفعيل الوصول لجدول سجل النشاطات الخاص بالمكتب
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Access Own Office Audit Logs" ON public.audit_logs;
CREATE POLICY "Access Own Office Audit Logs" ON public.audit_logs FOR ALL USING (
    public.is_admin() OR ((office_id = public.get_data_owner_id() OR user_id = auth.uid()) AND public.can_assistant_access_office())
);

-- تفعيل الوصول لجدول البروفايلات للمالك نفسه وللمحامي/المساعد المرتبط
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can see their own profile and linked profiles" ON public.profiles;
DROP POLICY IF EXISTS "Profiles self access" ON public.profiles;
DROP POLICY IF EXISTS "Profiles admin access" ON public.profiles;
DROP POLICY IF EXISTS "Lawyer see assistants" ON public.profiles;
DROP POLICY IF EXISTS "Assistant see lawyer" ON public.profiles;

-- تقسيم السياسة لتجنب التكرار اللانهائي (Infinite Recursion)
-- السياسة 1: المالك يرى نفسه
CREATE POLICY "Profiles self access" ON public.profiles FOR ALL USING (auth.uid() = id);

-- السياسة 2: المدير يرى الجميع
CREATE POLICY "Profiles admin access" ON public.profiles FOR ALL USING (public.is_admin());

-- السياسة 3: المحامي يرى مساعديه
CREATE POLICY "Lawyer see assistants" ON public.profiles FOR ALL USING (lawyer_id = auth.uid());

-- السياسة 4: المساعد يرى محاميه
CREATE POLICY "Assistant see lawyer" ON public.profiles FOR SELECT USING (
    id = public.get_my_lawyer_id()
);

-- سياسة للسماح للجميع برؤية المحامين (admins) في العرض العام
DROP POLICY IF EXISTS "Allow public read for admins" ON public.profiles;
CREATE POLICY "Allow public read for admins" ON public.profiles FOR SELECT USING (role = 'admin');

-- 8. تفعيل البث اللحظي (Realtime) لجدول الملفات الشخصية وجداول المكتب للإشعارات الفورية
ALTER TABLE public.profiles REPLICA IDENTITY FULL;
DO $$
DECLARE
    rt_table text;
    rt_tables text[] := ARRAY[
        'profiles', 'clients', 'cases', 'stages', 'sessions',
        'admin_tasks', 'appointments', 'accounting_entries',
        'assistants', 'invoices', 'invoice_items', 'case_documents',
        'site_finances', 'sync_deletions', 'voice_tasks', 'voice_task_recipients'
    ];
    is_all_tables boolean;
BEGIN
    SELECT puballtables INTO is_all_tables FROM pg_publication WHERE pubname = 'supabase_realtime';
    IF NOT COALESCE(is_all_tables, false) THEN
        FOREACH rt_table IN ARRAY rt_tables LOOP
            BEGIN
                EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', rt_table);
            EXCEPTION WHEN OTHERS THEN
                NULL;
            END;
        END LOOP;
    END IF;
END $$;
`;

interface ConfigurationModalProps {
  onRetry: () => void;
}

const ConfigurationModal: React.FC<ConfigurationModalProps> = ({ onRetry }) => {
  return (
    <div className="fixed inset-0 bg-black bg-opacity-75 flex items-center justify-center z-[200]">
      <div className="bg-white p-6 rounded-lg shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col">
        <div className="flex items-center gap-3 mb-4 text-amber-600">
          <ServerIcon className="w-8 h-8" />
          <h2 className="text-2xl font-bold">إصلاح شامل لقاعدة البيانات</h2>
        </div>

        <div className="overflow-y-auto flex-grow pr-2">
          <div className="bg-amber-50 border-s-4 border-amber-500 p-4 mb-4 rounded">
            <p className="text-amber-800 text-sm font-bold">
              سيقوم هذا السكربت بـ:
            </p>
            <ul className="text-xs text-amber-700 list-disc list-inside mt-1">
              <li>استعادة أسماء المستخدمين المفقودة.</li>
              <li>تجاوز تعليق "جاري التحميل" الناتج عن صلاحيات الجداول.</li>
              <li>منح الصلاحيات اللازمة فوراً.</li>
            </ul>
          </div>

          <div className="relative">
            <div className="flex justify-between items-center mb-2">
              <span className="text-xs font-bold text-gray-500">
                كود SQL للإصلاح:
              </span>
              <CopyButton textToCopy={unifiedScript} />
            </div>
            <pre
              className="bg-gray-900 text-green-400 p-3 rounded border border-gray-700 overflow-x-auto text-[10px] font-mono h-48"
              dir="ltr"
            >
              {unifiedScript}
            </pre>
          </div>

          <div className="mt-4 text-sm text-gray-600">
            <p>1. انسخ الكود أعلاه.</p>
            <p>
              2. اذهب لـ{" "}
              <a
                href="https://supabase.com/dashboard"
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue-600 underline"
              >
                SQL Editor
              </a>
              .
            </p>
            <p>
              3. الصق الكود واضغط <strong>Run</strong>.
            </p>
            <p>4. عد هنا واضغط "بدء التشغيل".</p>
          </div>
        </div>

        <div className="mt-6 flex justify-end pt-4 border-t">
          <button
            onClick={onRetry}
            className="px-8 py-3 bg-blue-600 text-white font-bold rounded-lg hover:bg-blue-700 transition-colors shadow-lg"
          >
            بدء التشغيل وتجاوز التحميل
          </button>
        </div>
      </div>
    </div>
  );
};

export default ConfigurationModal;
