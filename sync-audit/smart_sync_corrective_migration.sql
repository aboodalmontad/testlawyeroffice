-- ============================================================================
-- Smart Incremental Sync Corrective Migration (Safe & Idempotent)
-- تطبيق مكتب المحامي - ترحيل تصحيحي آمن وموحّد لنظام المزامنة والحذف الذري
-- ============================================================================
-- تعليمات التشغيل الآمن قبل التنفيذ على قاعدة الإنتاج:
-- 1. خذ نسخة احتياطية (Snapshot / Backup) من لوحة Supabase قبل التنفيذ.
-- 2. هذا السكربت لا يحذف أي بيانات أعمال (Clients/Cases/Sessions/etc.)
--    ولا يعيد تهيئة القاعدة، وهو آمن لإعادة التشغيل (Idempotent).
-- 3. قسّم التنفيذ إلى جزأين عند الاستخدام من Supabase SQL Editor:
--    - القسم الأول (1 -> 5): يُنفَّذ مباشرة ككتلة واحدة.
--    - القسم الثاني (6): فهارس CONCURRENTLY يجب تنفيذ كل أمر منها منفرداً
--      خارج أي كتلة معاملة (Transaction Block).
-- ============================================================================

-- ============================================================================
-- القسم 1: توحيد عمود updated_at ومؤقت التصاعد التلقائي (Monotonic Trigger)
-- ============================================================================

DO $$
DECLARE
    tbl TEXT;
    sync_tables TEXT[] := ARRAY[
        'profiles',
        'clients',
        'cases',
        'stages',
        'sessions',
        'admin_tasks',
        'appointments',
        'accounting_entries',
        'invoices',
        'invoice_items',
        'case_documents',
        'assistants',
        'site_finances',
        'voice_tasks',
        'voice_task_recipients'
    ];
BEGIN
    FOREACH tbl IN ARRAY sync_tables LOOP
        IF to_regclass(format('public.%I', tbl)) IS NOT NULL THEN
            EXECUTE format(
                'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW()',
                tbl
            );
            EXECUTE format(
                'UPDATE public.%I SET updated_at = NOW() WHERE updated_at IS NULL',
                tbl
            );
        END IF;
    END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.ensure_monotonic_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.updated_at := GREATEST(COALESCE(NEW.updated_at, NOW()), NOW());
        RETURN NEW;
    END IF;

    NEW.updated_at := GREATEST(
        COALESCE(NEW.updated_at, NOW()),
        COALESCE(OLD.updated_at, '-infinity'::TIMESTAMPTZ),
        NOW()
    );
    RETURN NEW;
END;
$$;

DO $$
DECLARE
    tbl TEXT;
    trigger_tables TEXT[] := ARRAY[
        'profiles',
        'clients',
        'cases',
        'stages',
        'sessions',
        'admin_tasks',
        'appointments',
        'accounting_entries',
        'invoices',
        'invoice_items',
        'case_documents',
        'assistants',
        'site_finances',
        'voice_tasks',
        'voice_task_recipients'
    ];
BEGIN
    FOREACH tbl IN ARRAY trigger_tables LOOP
        IF to_regclass(format('public.%I', tbl)) IS NOT NULL THEN
            EXECUTE format(
                'DROP TRIGGER IF EXISTS %I_monotonic_updated_at_trg ON public.%I',
                tbl, tbl
            );
            EXECUTE format(
                'CREATE TRIGGER %I_monotonic_updated_at_trg BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.ensure_monotonic_updated_at()',
                tbl, tbl
            );
        END IF;
    END LOOP;
END $$;

-- ============================================================================
-- القسم 2: دوال التحقق الأمني (RLS Security Helpers) مع search_path صلب
-- ============================================================================

CREATE OR REPLACE FUNCTION public.auth_is_admin()
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
BEGIN
    RETURN EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = auth.uid() AND role = 'admin'
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.auth_effective_office_id()
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
    v_lawyer_id UUID;
BEGIN
    SELECT lawyer_id INTO v_lawyer_id
    FROM public.profiles
    WHERE id = auth.uid();

    RETURN COALESCE(v_lawyer_id, auth.uid());
END;
$$;

CREATE OR REPLACE FUNCTION public.assistant_has_permission(perm_key TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
    v_perms JSONB;
    v_lawyer_id UUID;
    v_role TEXT;
    v_approved BOOLEAN;
    v_active BOOLEAN;
    v_has_any BOOLEAN := FALSE;
BEGIN
    SELECT permissions, lawyer_id, role, is_approved, is_active
    INTO v_perms, v_lawyer_id, v_role, v_approved, v_active
    FROM public.profiles
    WHERE id = auth.uid();

    IF v_role = 'admin' THEN
        RETURN TRUE;
    END IF;

    -- يجب أن يكون مالك المكتب معتمداً ونشطاً
    IF v_lawyer_id IS NULL THEN
        RETURN COALESCE(v_approved, FALSE) = TRUE AND COALESCE(v_active, TRUE) = TRUE;
    END IF;

    -- المساعد غير المعتمد أو الموقوف لا يملك أي صلاحية
    IF COALESCE(v_approved, FALSE) IS NOT TRUE OR COALESCE(v_active, TRUE) IS NOT TRUE THEN
        RETURN FALSE;
    END IF;

    IF v_perms IS NOT NULL AND jsonb_typeof(v_perms) = 'object' THEN
        IF v_perms ? 'permissions' AND jsonb_typeof(v_perms -> 'permissions') = 'object' THEN
            v_perms := v_perms -> 'permissions';
        END IF;
    END IF;

    IF v_perms IS NULL OR jsonb_typeof(v_perms) <> 'object' OR v_perms = '{}'::jsonb THEN
        RETURN FALSE;
    END IF;

    IF COALESCE((v_perms ->> 'office_approved')::BOOLEAN, TRUE) = FALSE THEN
        RETURN FALSE;
    END IF;

    SELECT EXISTS (
        SELECT 1
        FROM jsonb_each_text(v_perms) AS kv(k, v)
        WHERE kv.k LIKE 'can\_%' ESCAPE '\' AND lower(COALESCE(kv.v, 'false')) = 'true'
    ) INTO v_has_any;

    IF NOT v_has_any THEN
        RETURN FALSE;
    END IF;

    IF perm_key = 'can_view_appointments' AND NOT (v_perms ? 'can_view_appointments') THEN
        RETURN COALESCE((v_perms ->> 'can_view_agenda')::BOOLEAN, FALSE);
    END IF;

    RETURN COALESCE((v_perms ->> perm_key)::BOOLEAN, FALSE);
END;
$$;

-- تحديث دوال التوافق في supabase_schema.sql لضبط search_path أيضاً
DO $$
BEGIN
    IF to_regprocedure('public.is_admin()') IS NOT NULL THEN
        ALTER FUNCTION public.is_admin() SET search_path = public, pg_temp;
    END IF;
END $$;

REVOKE ALL ON FUNCTION public.auth_is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.auth_is_admin() TO authenticated;

REVOKE ALL ON FUNCTION public.auth_effective_office_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.auth_effective_office_id() TO authenticated;

REVOKE ALL ON FUNCTION public.assistant_has_permission(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.assistant_has_permission(TEXT) TO authenticated;

-- ============================================================================
-- القسم 3: اعتماد atomic_delete_sync_record كمسار وحيد وذري للحذف + إلغاء الازدواجية
-- ============================================================================
-- 1. إسقاط التريغر القديم log_sync_deletion الذي كان يسجل الحذف بشكل مزدوج
--    ويبتلع الأخطاء عبر EXCEPTION WHEN OTHERS.
-- 2. إنشاء دالة atomic_delete_sync_record الصلبة التي:
--    - تتحقق من المصادقة auth.uid() ولا تثق أعمىً بـ p_user_id من الواجهة.
--    - تتحقق من عزل المكاتب وصلاحيات الحذف التفصيلية للمساعد والـ assigned-only.
--    - تُدرج سجل الحذف (بما في ذلك التوابع المتسلسلة) وتحذف السجل الأصلي
--      في معاملة ذرية واحدة (إذا فشل التسجيل أو الحذف يتراجع الكل).
--    - تُرجع JSONB منظماً يوضح نجاح/حالة العملية بدقة.
-- ============================================================================

DO $$
DECLARE
    tbl TEXT;
    old_trig_tables TEXT[] := ARRAY[
        'clients',
        'cases',
        'stages',
        'sessions',
        'admin_tasks',
        'appointments',
        'accounting_entries',
        'invoices',
        'invoice_items',
        'case_documents',
        'assistants',
        'site_finances',
        'voice_tasks',
        'voice_task_recipients'
    ];
BEGIN
    FOREACH tbl IN ARRAY old_trig_tables LOOP
        IF to_regclass(format('public.%I', tbl)) IS NOT NULL THEN
            EXECUTE format(
                'DROP TRIGGER IF EXISTS %I_deletion_trigger ON public.%I',
                tbl, tbl
            );
        END IF;
    END LOOP;
END $$;

DROP FUNCTION IF EXISTS public.log_sync_deletion();
DROP FUNCTION IF EXISTS public.atomic_delete_sync_record(TEXT, TEXT, UUID);

CREATE OR REPLACE FUNCTION public.atomic_delete_sync_record(
    p_table_name TEXT,
    p_record_id TEXT,
    p_user_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_allowed_tables TEXT[] := ARRAY[
        'clients',
        'cases',
        'stages',
        'sessions',
        'admin_tasks',
        'appointments',
        'accounting_entries',
        'invoices',
        'invoice_items',
        'case_documents',
        'assistants',
        'site_finances',
        'voice_tasks',
        'voice_task_recipients',
        'profiles'
    ];
    v_caller_id UUID;
    v_caller_role TEXT;
    v_caller_lawyer_id UUID;
    v_caller_approved BOOLEAN;
    v_caller_active BOOLEAN;
    v_caller_perms JSONB;
    v_caller_full_name TEXT;
    v_is_admin BOOLEAN := FALSE;
    v_is_assistant BOOLEAN := FALSE;
    v_effective_office_id UUID;
    v_target_office_id UUID;
    v_tombstone_user_id UUID;
    v_has_any_perm BOOLEAN := FALSE;
    v_only_assigned BOOLEAN := FALSE;
    v_assignee TEXT;
    v_row_exists BOOLEAN := FALSE;
    v_other_office_exists BOOLEAN := FALSE;
    v_tombstone_exists BOOLEAN := FALSE;
    v_deleted_rows INTEGER := 0;
    v_logged_count INTEGER := 0;
    v_extra_logged INTEGER := 0;
    v_deleted_at TIMESTAMPTZ := NOW();
    v_norm_caller_name TEXT;
    v_norm_assignee TEXT;
BEGIN
    v_caller_id := auth.uid();
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required for atomic_delete_sync_record';
    END IF;

    IF p_record_id IS NULL OR btrim(p_record_id) = '' THEN
        RAISE EXCEPTION 'Record ID is required for atomic_delete_sync_record';
    END IF;

    IF p_table_name IS NULL OR NOT (p_table_name = ANY(v_allowed_tables)) THEN
        RAISE EXCEPTION 'Table % is not allowed for sync deletion', COALESCE(p_table_name, '<null>');
    END IF;

    IF to_regclass(format('public.%I', p_table_name)) IS NULL THEN
        RETURN jsonb_build_object(
            'success', FALSE,
            'table_name', p_table_name,
            'record_id', p_record_id,
            'deleted', FALSE,
            'logged', FALSE,
            'reason', 'target_table_does_not_exist'
        );
    END IF;

    SELECT role, lawyer_id, is_approved, is_active, permissions, full_name
    INTO v_caller_role, v_caller_lawyer_id, v_caller_approved, v_caller_active, v_caller_perms, v_caller_full_name
    FROM public.profiles
    WHERE id = v_caller_id;

    v_is_admin := (v_caller_role = 'admin');
    v_is_assistant := (NOT v_is_admin) AND (v_caller_lawyer_id IS NOT NULL);
    v_effective_office_id := COALESCE(v_caller_lawyer_id, v_caller_id);

    IF NOT v_is_admin THEN
        IF COALESCE(v_caller_approved, FALSE) IS NOT TRUE OR COALESCE(v_caller_active, TRUE) IS NOT TRUE THEN
            RAISE EXCEPTION 'Account is not approved or active';
        END IF;

        IF p_user_id IS NOT NULL AND p_user_id <> v_effective_office_id AND p_user_id <> v_caller_id THEN
            RAISE EXCEPTION 'Unauthorized deletion attempt across office boundaries';
        END IF;

        IF p_table_name = 'profiles' THEN
            RAISE EXCEPTION 'Only platform administrators can delete profiles';
        END IF;

        IF p_table_name = 'site_finances' THEN
            RAISE EXCEPTION 'Only platform administrators can delete site finances';
        END IF;

        v_target_office_id := v_effective_office_id;
    ELSE
        v_target_office_id := COALESCE(p_user_id, v_effective_office_id);
    END IF;

    -- التحقق من صلاحيات المساعد الدقيقة
    IF v_is_assistant THEN
        IF v_caller_perms IS NOT NULL AND jsonb_typeof(v_caller_perms) = 'object' THEN
            IF v_caller_perms ? 'permissions' AND jsonb_typeof(v_caller_perms -> 'permissions') = 'object' THEN
                v_caller_perms := v_caller_perms -> 'permissions';
            END IF;
        END IF;

        IF v_caller_perms IS NULL OR jsonb_typeof(v_caller_perms) <> 'object' OR v_caller_perms = '{}'::jsonb THEN
            RAISE EXCEPTION 'Assistant has no configured office permissions';
        END IF;

        IF COALESCE((v_caller_perms ->> 'office_approved')::BOOLEAN, TRUE) = FALSE THEN
            RAISE EXCEPTION 'Assistant office membership is not approved';
        END IF;

        SELECT EXISTS (
            SELECT 1
            FROM jsonb_each_text(v_caller_perms) AS kv(k, v)
            WHERE kv.k LIKE 'can\_%' ESCAPE '\' AND lower(COALESCE(kv.v, 'false')) = 'true'
        ) INTO v_has_any_perm;

        IF NOT v_has_any_perm THEN
            RAISE EXCEPTION 'Assistant lacks active office permissions';
        END IF;

        IF p_table_name = 'clients' AND COALESCE((v_caller_perms ->> 'can_delete_client')::BOOLEAN, FALSE) IS NOT TRUE THEN
            RAISE EXCEPTION 'Assistant lacks can_delete_client permission';
        ELSIF p_table_name IN ('cases', 'stages') AND (
            COALESCE((v_caller_perms ->> 'can_delete_case')::BOOLEAN, FALSE) IS NOT TRUE
            OR COALESCE((v_caller_perms ->> 'can_view_clients')::BOOLEAN, FALSE) IS NOT TRUE
        ) THEN
            RAISE EXCEPTION 'Assistant lacks can_delete_case permission';
        ELSIF p_table_name = 'sessions' AND COALESCE((v_caller_perms ->> 'can_delete_session')::BOOLEAN, FALSE) IS NOT TRUE THEN
            RAISE EXCEPTION 'Assistant lacks can_delete_session permission';
        ELSIF p_table_name = 'admin_tasks' AND COALESCE((v_caller_perms ->> 'can_delete_admin_task')::BOOLEAN, FALSE) IS NOT TRUE THEN
            RAISE EXCEPTION 'Assistant lacks can_delete_admin_task permission';
        ELSIF p_table_name = 'case_documents' AND COALESCE((v_caller_perms ->> 'can_delete_document')::BOOLEAN, FALSE) IS NOT TRUE THEN
            RAISE EXCEPTION 'Assistant lacks can_delete_document permission';
        ELSIF p_table_name = 'accounting_entries' AND COALESCE((v_caller_perms ->> 'can_delete_financial_entry')::BOOLEAN, FALSE) IS NOT TRUE THEN
            RAISE EXCEPTION 'Assistant lacks can_delete_financial_entry permission';
        ELSIF p_table_name IN ('invoices', 'invoice_items') AND COALESCE((v_caller_perms ->> 'can_manage_invoices')::BOOLEAN, FALSE) IS NOT TRUE THEN
            RAISE EXCEPTION 'Assistant lacks can_manage_invoices permission';
        ELSIF p_table_name = 'appointments' AND COALESCE((v_caller_perms ->> 'can_view_agenda')::BOOLEAN, FALSE) IS NOT TRUE THEN
            RAISE EXCEPTION 'Assistant lacks can_view_agenda permission';
        ELSIF p_table_name = 'assistants' THEN
            RAISE EXCEPTION 'Assistants cannot delete office assistant records';
        END IF;

        v_only_assigned := COALESCE((v_caller_perms ->> 'only_assigned_tasks_and_sessions')::BOOLEAN, FALSE);
    END IF;

    -- التحقق من وجود السجل وملكيته داخل المكتب
    IF p_table_name = 'profiles' THEN
        SELECT EXISTS (
            SELECT 1 FROM public.profiles WHERE id::TEXT = p_record_id
        ) INTO v_row_exists;
        v_tombstone_user_id := COALESCE(p_user_id, v_target_office_id);
    ELSIF p_table_name = 'assistants' THEN
        SELECT EXISTS (
            SELECT 1 FROM public.assistants
            WHERE name = p_record_id AND user_id = v_target_office_id
        ) INTO v_row_exists;
        v_tombstone_user_id := v_target_office_id;
    ELSIF p_table_name = 'voice_tasks' THEN
        SELECT EXISTS (
            SELECT 1 FROM public.voice_tasks
            WHERE id::TEXT = p_record_id AND (v_is_admin OR sender_id = v_caller_id)
        ) INTO v_row_exists;
        v_tombstone_user_id := COALESCE(v_target_office_id, v_caller_id);
    ELSIF p_table_name = 'voice_task_recipients' THEN
        SELECT EXISTS (
            SELECT 1 FROM public.voice_task_recipients r
            LEFT JOIN public.voice_tasks t ON t.id = r.voice_task_id
            WHERE r.id::TEXT = p_record_id
              AND (v_is_admin OR r.recipient_id = v_caller_id OR t.sender_id = v_caller_id)
        ) INTO v_row_exists;
        v_tombstone_user_id := v_caller_id;
    ELSIF p_table_name = 'site_finances' THEN
        SELECT EXISTS (
            SELECT 1 FROM public.site_finances WHERE id::TEXT = p_record_id
        ) INTO v_row_exists;
        v_tombstone_user_id := COALESCE(v_target_office_id, v_caller_id);
    ELSE
        EXECUTE format(
            'SELECT EXISTS (SELECT 1 FROM public.%I WHERE id::TEXT = $1 AND user_id = $2)',
            p_table_name
        ) INTO v_row_exists USING p_record_id, v_target_office_id;
        v_tombstone_user_id := v_target_office_id;
    END IF;

    -- منع تجاوز الحدود إذا كان السجل تابعاً لمكتب آخر
    IF NOT v_row_exists AND NOT v_is_admin THEN
        IF p_table_name = 'voice_tasks' THEN
            SELECT EXISTS (SELECT 1 FROM public.voice_tasks WHERE id::TEXT = p_record_id) INTO v_other_office_exists;
        ELSIF p_table_name = 'voice_task_recipients' THEN
            SELECT EXISTS (SELECT 1 FROM public.voice_task_recipients WHERE id::TEXT = p_record_id) INTO v_other_office_exists;
        ELSIF p_table_name <> 'assistants' THEN
            EXECUTE format(
                'SELECT EXISTS (SELECT 1 FROM public.%I WHERE id::TEXT = $1)',
                p_table_name
            ) INTO v_other_office_exists USING p_record_id;
        END IF;

        IF v_other_office_exists THEN
            RAISE EXCEPTION 'Unauthorized deletion attempt: record belongs to another office';
        END IF;

        SELECT EXISTS (
            SELECT 1 FROM public.sync_deletions
            WHERE table_name = p_table_name
              AND record_id = p_record_id
              AND user_id = v_tombstone_user_id
        ) INTO v_tombstone_exists;

        RETURN jsonb_build_object(
            'success', TRUE,
            'table_name', p_table_name,
            'record_id', p_record_id,
            'user_id', v_tombstone_user_id,
            'deleted', FALSE,
            'logged', v_tombstone_exists,
            'already_deleted', TRUE,
            'logged_count', 0,
            'deleted_at', v_deleted_at,
            'reason', CASE WHEN v_tombstone_exists THEN 'already_deleted' ELSE 'not_found_in_office' END
        );
    END IF;

    IF NOT v_row_exists THEN
        RETURN jsonb_build_object(
            'success', TRUE,
            'table_name', p_table_name,
            'record_id', p_record_id,
            'user_id', v_tombstone_user_id,
            'deleted', FALSE,
            'logged', FALSE,
            'already_deleted', TRUE,
            'logged_count', 0,
            'deleted_at', v_deleted_at,
            'reason', 'not_found'
        );
    END IF;

    -- التحقق من التخصيص للمساعد إذا كان مفعلاً only_assigned_tasks_and_sessions
    IF v_is_assistant AND v_only_assigned AND p_table_name IN ('sessions', 'admin_tasks') THEN
        EXECUTE format(
            'SELECT assignee FROM public.%I WHERE id::TEXT = $1 AND user_id = $2',
            p_table_name
        ) INTO v_assignee USING p_record_id, v_target_office_id;

        v_norm_caller_name := lower(btrim(regexp_replace(COALESCE(v_caller_full_name, ''), '\s+', ' ', 'g')));
        v_norm_assignee := lower(btrim(regexp_replace(COALESCE(v_assignee, ''), '\s+', ' ', 'g')));

        IF v_norm_assignee = ''
           OR v_norm_assignee IN ('بدون تخصيص', 'الجميع')
           OR (v_norm_assignee <> v_norm_caller_name AND v_norm_assignee <> lower(v_caller_id::TEXT)) THEN
            RAISE EXCEPTION 'Unauthorized: assistant can only delete assigned records';
        END IF;
    END IF;

    -- تسجيل الحذوفات المتسلسلة للكيانات التابعة في نفس المعاملة قبل الحذف الأبوي
    IF p_table_name = 'clients' THEN
        INSERT INTO public.sync_deletions (table_name, record_id, user_id, deleted_at)
        SELECT 'sessions', s.id::TEXT, v_target_office_id, v_deleted_at
        FROM public.sessions s
        JOIN public.stages st ON st.id = s.stage_id
        JOIN public.cases c ON c.id = st.case_id
        WHERE c.client_id = p_record_id AND s.user_id = v_target_office_id;
        GET DIAGNOSTICS v_extra_logged = ROW_COUNT;
        v_logged_count := v_logged_count + v_extra_logged;

        INSERT INTO public.sync_deletions (table_name, record_id, user_id, deleted_at)
        SELECT 'stages', st.id::TEXT, v_target_office_id, v_deleted_at
        FROM public.stages st
        JOIN public.cases c ON c.id = st.case_id
        WHERE c.client_id = p_record_id AND st.user_id = v_target_office_id;
        GET DIAGNOSTICS v_extra_logged = ROW_COUNT;
        v_logged_count := v_logged_count + v_extra_logged;

        INSERT INTO public.sync_deletions (table_name, record_id, user_id, deleted_at)
        SELECT 'case_documents', d.id::TEXT, v_target_office_id, v_deleted_at
        FROM public.case_documents d
        JOIN public.cases c ON c.id = d.case_id
        WHERE c.client_id = p_record_id AND d.user_id = v_target_office_id;
        GET DIAGNOSTICS v_extra_logged = ROW_COUNT;
        v_logged_count := v_logged_count + v_extra_logged;

        INSERT INTO public.sync_deletions (table_name, record_id, user_id, deleted_at)
        SELECT 'cases', c.id::TEXT, v_target_office_id, v_deleted_at
        FROM public.cases c
        WHERE c.client_id = p_record_id AND c.user_id = v_target_office_id;
        GET DIAGNOSTICS v_extra_logged = ROW_COUNT;
        v_logged_count := v_logged_count + v_extra_logged;
    ELSIF p_table_name = 'cases' THEN
        INSERT INTO public.sync_deletions (table_name, record_id, user_id, deleted_at)
        SELECT 'sessions', s.id::TEXT, v_target_office_id, v_deleted_at
        FROM public.sessions s
        JOIN public.stages st ON st.id = s.stage_id
        WHERE st.case_id = p_record_id AND s.user_id = v_target_office_id;
        GET DIAGNOSTICS v_extra_logged = ROW_COUNT;
        v_logged_count := v_logged_count + v_extra_logged;

        INSERT INTO public.sync_deletions (table_name, record_id, user_id, deleted_at)
        SELECT 'stages', st.id::TEXT, v_target_office_id, v_deleted_at
        FROM public.stages st
        WHERE st.case_id = p_record_id AND st.user_id = v_target_office_id;
        GET DIAGNOSTICS v_extra_logged = ROW_COUNT;
        v_logged_count := v_logged_count + v_extra_logged;

        INSERT INTO public.sync_deletions (table_name, record_id, user_id, deleted_at)
        SELECT 'case_documents', d.id::TEXT, v_target_office_id, v_deleted_at
        FROM public.case_documents d
        WHERE d.case_id = p_record_id AND d.user_id = v_target_office_id;
        GET DIAGNOSTICS v_extra_logged = ROW_COUNT;
        v_logged_count := v_logged_count + v_extra_logged;
    ELSIF p_table_name = 'stages' THEN
        INSERT INTO public.sync_deletions (table_name, record_id, user_id, deleted_at)
        SELECT 'sessions', s.id::TEXT, v_target_office_id, v_deleted_at
        FROM public.sessions s
        WHERE s.stage_id = p_record_id AND s.user_id = v_target_office_id;
        GET DIAGNOSTICS v_extra_logged = ROW_COUNT;
        v_logged_count := v_logged_count + v_extra_logged;
    ELSIF p_table_name = 'invoices' THEN
        INSERT INTO public.sync_deletions (table_name, record_id, user_id, deleted_at)
        SELECT 'invoice_items', i.id::TEXT, v_target_office_id, v_deleted_at
        FROM public.invoice_items i
        WHERE i.invoice_id = p_record_id AND i.user_id = v_target_office_id;
        GET DIAGNOSTICS v_extra_logged = ROW_COUNT;
        v_logged_count := v_logged_count + v_extra_logged;
    ELSIF p_table_name = 'voice_tasks' THEN
        INSERT INTO public.sync_deletions (table_name, record_id, user_id, deleted_at)
        SELECT 'voice_task_recipients', r.id::TEXT, r.recipient_id, v_deleted_at
        FROM public.voice_task_recipients r
        WHERE r.voice_task_id::TEXT = p_record_id;
        GET DIAGNOSTICS v_extra_logged = ROW_COUNT;
        v_logged_count := v_logged_count + v_extra_logged;
    END IF;

    -- تسجيل حذف السجل الهدف نفسه في sync_deletions (مسار وحيد غير مزدوج)
    IF p_table_name <> 'profiles' THEN
        INSERT INTO public.sync_deletions (table_name, record_id, user_id, deleted_at)
        VALUES (p_table_name, p_record_id, v_tombstone_user_id, v_deleted_at);
        v_logged_count := v_logged_count + 1;
    END IF;

    -- تنفيذ الحذف الفعلي ضمن نفس المعاملة الذرية
    IF p_table_name = 'profiles' THEN
        DELETE FROM public.profiles WHERE id::TEXT = p_record_id;
    ELSIF p_table_name = 'assistants' THEN
        DELETE FROM public.assistants WHERE name = p_record_id AND user_id = v_target_office_id;
    ELSIF p_table_name = 'voice_tasks' THEN
        DELETE FROM public.voice_tasks WHERE id::TEXT = p_record_id AND (v_is_admin OR sender_id = v_caller_id);
    ELSIF p_table_name = 'voice_task_recipients' THEN
        DELETE FROM public.voice_task_recipients r
        WHERE r.id::TEXT = p_record_id
          AND (
              v_is_admin
              OR r.recipient_id = v_caller_id
              OR EXISTS (SELECT 1 FROM public.voice_tasks t WHERE t.id = r.voice_task_id AND t.sender_id = v_caller_id)
          );
    ELSIF p_table_name = 'site_finances' THEN
        DELETE FROM public.site_finances WHERE id::TEXT = p_record_id;
    ELSE
        EXECUTE format(
            'DELETE FROM public.%I WHERE id::TEXT = $1 AND user_id = $2',
            p_table_name
        ) USING p_record_id, v_target_office_id;
    END IF;

    GET DIAGNOSTICS v_deleted_rows = ROW_COUNT;
    IF v_deleted_rows = 0 THEN
        RAISE EXCEPTION 'Atomic delete failed: target row disappeared before delete for %:%', p_table_name, p_record_id;
    END IF;

    RETURN jsonb_build_object(
        'success', TRUE,
        'table_name', p_table_name,
        'record_id', p_record_id,
        'user_id', v_tombstone_user_id,
        'deleted', TRUE,
        'logged', (p_table_name <> 'profiles'),
        'already_deleted', FALSE,
        'logged_count', v_logged_count,
        'deleted_at', v_deleted_at
    );
END;
$$;

REVOKE ALL ON FUNCTION public.atomic_delete_sync_record(TEXT, TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.atomic_delete_sync_record(TEXT, TEXT, UUID) TO authenticated;

-- ============================================================================
-- القسم 4: تصحيح ومواءمة سياسات RLS مع visibilityControl.ts و schema.sql الفعلي
-- ============================================================================

DO $$
DECLARE
    tbl TEXT;
    rls_tables TEXT[] := ARRAY[
        'profiles', 'clients', 'cases', 'stages', 'sessions',
        'admin_tasks', 'appointments', 'accounting_entries',
        'invoices', 'invoice_items', 'case_documents', 'assistants',
        'site_finances', 'sync_deletions', 'voice_tasks', 'voice_task_recipients'
    ];
BEGIN
    FOREACH tbl IN ARRAY rls_tables LOOP
        IF to_regclass(format('public.%I', tbl)) IS NOT NULL THEN
            EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
        END IF;
    END LOOP;
END $$;

-- مواءمة سياسات profiles لضمان سماحية INSERT و UPDATE لصاحب الحساب والمدير العام (ومساعدي المحامي في UPDATE)
DROP POLICY IF EXISTS "profiles_insert_policy" ON public.profiles;
DROP POLICY IF EXISTS "Users can insert their own profile" ON public.profiles;
CREATE POLICY "profiles_insert_policy" ON public.profiles FOR INSERT WITH CHECK (
    id = auth.uid() OR public.auth_is_admin()
);

DROP POLICY IF EXISTS "profiles_update_policy" ON public.profiles;
DROP POLICY IF EXISTS "Users can update their own profile or their assistants" ON public.profiles;
CREATE POLICY "profiles_update_policy" ON public.profiles FOR UPDATE USING (
    id = auth.uid() OR lawyer_id = auth.uid() OR public.auth_is_admin()
) WITH CHECK (
    id = auth.uid() OR lawyer_id = auth.uid() OR public.auth_is_admin()
);

-- مواءمة appointments مع can_view_agenda بدل can_view_appointments غير المعرفة
DROP POLICY IF EXISTS "appointments_office_policy" ON public.appointments;
CREATE POLICY "appointments_office_policy" ON public.appointments FOR ALL USING (
    public.auth_is_admin() OR (
        user_id = public.auth_effective_office_id() AND
        (user_id = auth.uid() OR public.assistant_has_permission('can_view_agenda'))
    )
) WITH CHECK (
    public.auth_is_admin() OR (
        user_id = public.auth_effective_office_id() AND
        (user_id = auth.uid() OR public.assistant_has_permission('can_view_agenda'))
    )
);

-- مواءمة case_documents مع can_view_documents + can_view_cases
DROP POLICY IF EXISTS "case_documents_office_policy" ON public.case_documents;
CREATE POLICY "case_documents_office_policy" ON public.case_documents FOR ALL USING (
    public.auth_is_admin() OR (
        user_id = public.auth_effective_office_id() AND
        (
            user_id = auth.uid() OR
            (
                public.assistant_has_permission('can_view_documents') AND
                public.assistant_has_permission('can_view_cases')
            )
        )
    )
) WITH CHECK (
    public.auth_is_admin() OR (
        user_id = public.auth_effective_office_id() AND
        (
            user_id = auth.uid() OR
            (
                public.assistant_has_permission('can_view_documents') AND
                public.assistant_has_permission('can_view_cases')
            )
        )
    )
);

-- قراءة sync_deletions لأعضاء المكتب المعتمدين فقط، وحصر الكتابة بمسار atomic_delete_sync_record (أو المدير العام)
DROP POLICY IF EXISTS "Users can access their office data" ON public.sync_deletions;
DROP POLICY IF EXISTS "sync_deletions_office_policy" ON public.sync_deletions;
DROP POLICY IF EXISTS "sync_deletions_select_policy" ON public.sync_deletions;
DROP POLICY IF EXISTS "sync_deletions_admin_write_policy" ON public.sync_deletions;

CREATE POLICY "sync_deletions_select_policy" ON public.sync_deletions FOR SELECT USING (
    public.auth_is_admin() OR (
        user_id = public.auth_effective_office_id()
        AND EXISTS (
            SELECT 1 FROM public.profiles p
            WHERE p.id = auth.uid()
              AND COALESCE(p.is_approved, FALSE) = TRUE
              AND COALESCE(p.is_active, TRUE) = TRUE
        )
    )
);

CREATE POLICY "sync_deletions_admin_write_policy" ON public.sync_deletions FOR ALL USING (
    public.auth_is_admin()
) WITH CHECK (
    public.auth_is_admin()
);

-- تصحيح voice_tasks و voice_task_recipients لاستخدام العمود الفعلي voice_task_id
DO $$
BEGIN
    IF to_regclass('public.voice_tasks') IS NOT NULL AND to_regclass('public.voice_task_recipients') IS NOT NULL THEN
        DROP POLICY IF EXISTS "voice_tasks_access_policy" ON public.voice_tasks;
        CREATE POLICY "voice_tasks_access_policy" ON public.voice_tasks FOR ALL USING (
            sender_id = auth.uid() OR
            EXISTS (
                SELECT 1 FROM public.voice_task_recipients r
                WHERE r.voice_task_id = voice_tasks.id AND r.recipient_id = auth.uid()
            )
        ) WITH CHECK (
            sender_id = auth.uid()
        );

        DROP POLICY IF EXISTS "voice_task_recipients_access_policy" ON public.voice_task_recipients;
        CREATE POLICY "voice_task_recipients_access_policy" ON public.voice_task_recipients FOR ALL USING (
            recipient_id = auth.uid() OR
            EXISTS (
                SELECT 1 FROM public.voice_tasks t
                WHERE t.id = voice_task_recipients.voice_task_id AND t.sender_id = auth.uid()
            )
        ) WITH CHECK (
            recipient_id = auth.uid() OR
            EXISTS (
                SELECT 1 FROM public.voice_tasks t
                WHERE t.id = voice_task_recipients.voice_task_id AND t.sender_id = auth.uid()
            )
        );
    END IF;
END $$;

-- ============================================================================
-- القسم 5: استعلامات التحقق بعد التنفيذ (Verification Queries)
-- ============================================================================
-- نفّذ الاستعلامات التالية بعد الترحيل للتأكد من الحالة النهائية:
--
-- 1) التأكد من إزالة جميع تريغرات log_sync_deletion القديمة:
-- SELECT event_object_table, trigger_name
-- FROM information_schema.triggers
-- WHERE trigger_schema = 'public' AND trigger_name LIKE '%deletion_trigger%';
--
-- 2) التأكد من خصائص دالة atomic_delete_sync_record:
-- SELECT proname, prosecdef, proconfig
-- FROM pg_proc
-- WHERE pronamespace = 'public'::regnamespace AND proname = 'atomic_delete_sync_record';
--
-- 3) التأكد من وجود فهارس sync_deletions والجداول:
-- SELECT tablename, indexname FROM pg_indexes WHERE schemaname = 'public' ORDER BY tablename, indexname;
-- ============================================================================

-- ============================================================================
-- القسم 6: الفهارس الآمنة للإنتاج (تُشغّل خارج أي معاملة / بدون BEGIN..COMMIT)
-- ============================================================================
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_clients_user_updated_id ON public.clients (user_id, updated_at, id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_cases_user_updated_id ON public.cases (user_id, updated_at, id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_stages_user_updated_id ON public.stages (user_id, updated_at, id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_sessions_user_updated_id ON public.sessions (user_id, updated_at, id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_admin_tasks_user_updated_id ON public.admin_tasks (user_id, updated_at, id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_appointments_user_updated_id ON public.appointments (user_id, updated_at, id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_accounting_entries_user_updated_id ON public.accounting_entries (user_id, updated_at, id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_invoices_user_updated_id ON public.invoices (user_id, updated_at, id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_invoice_items_user_updated_id ON public.invoice_items (user_id, updated_at, id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_case_documents_user_updated_id ON public.case_documents (user_id, updated_at, id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_assistants_user_updated_name ON public.assistants (user_id, updated_at, name);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_sync_deletions_user_id_row ON public.sync_deletions (user_id, id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_sync_deletions_user_deleted_at_id ON public.sync_deletions (user_id, deleted_at, id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_sync_deletions_table_record ON public.sync_deletions (table_name, record_id);

-- ============================================================================
-- خطة التراجع الآمن (Safe Rollback Plan - عند الحاجة الطارئة فقط):
-- ============================================================================
-- في حال الحاجة لإعادة التريغر مؤقتاً لنسخة عميل قديمة قبل التحديث:
-- CREATE OR REPLACE FUNCTION public.log_sync_deletion() RETURNS TRIGGER AS $$ ... $$ LANGUAGE plpgsql SECURITY DEFINER;
-- ثم إعادة إنشاء *_deletion_trigger من ملف supabase_schema.sql.
-- ولا يتأثر أي سجل بيانات موجود نهائياً.
-- ============================================================================

-- تحديث كاش PostgREST فوراً للتعرف على الدوال الجديدة مثل atomic_delete_sync_record:
NOTIFY pgrst, 'reload schema';

