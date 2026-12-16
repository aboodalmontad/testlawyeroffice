-- ============================================================================
-- Supabase Smart Incremental Sync - Production-Safe Zero-Downtime Indexes & RLS
-- ============================================================================
-- مصمم خصيصاً للتطبيق المباشر على بيئات الإنتاج الحية (Production Zero-Downtime):
-- 1. لا يتسبب في أي توقف للنظام (Non-blocking): استخدام CONCURRENTLY بدون كتل المعاملات (No BEGIN/COMMIT).
-- 2. يدعم المزامنة التفاضلية الذكية 100% عبر فهارس مركبة تغطي: (user_id, updated_at, id).
-- 3. يتضمن فهارس جزئية (Partial Indexes) لتسريع الاستعلامات والمهام النشطة والحذوفات.
-- 4. يطبق سياسات حماية صارمة على مستوى الصفوف (Row Level Security - RLS) مطابقة لقواعد visibilityControl.ts.
-- 5. يتضمن دالة RPC خادمية ذرية آمنة (Atomic Transaction) لتسجيل الحذف وحذف السجل الأصلي معاً.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- الخطوة 1: ضمان وجود عمود updated_at والدوال المشغلة (Triggers)
-- ----------------------------------------------------------------------------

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

-- دالة خادم لضمان عدم تراجع توقيت updated_at ومواءمته مع توقيت الخادم الحقيقي
CREATE OR REPLACE FUNCTION public.ensure_monotonic_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.updated_at IS NULL THEN
        NEW.updated_at := NOW();
    ELSE
        NEW.updated_at := GREATEST(NEW.updated_at, COALESCE(OLD.updated_at, '-infinity'::TIMESTAMPTZ), NOW());
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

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
                'CREATE TRIGGER %I_monotonic_updated_at_trg BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.ensure_monotonic_updated_at()',
                tbl, tbl
            );
        END IF;
    END LOOP;
END $$;


-- ----------------------------------------------------------------------------
-- الخطوة 2: دالة RPC خادمية ذرية آمنة (Atomic Deletion RPC)
-- لتنفيذ تسجيل الحذف في sync_deletions وحذف السجل الأصلي في معاملة واحدة (Transaction)
-- مع التحقق الصارم من أسماء الجداول المسموح بها وصلاحيات المكتب.
-- ----------------------------------------------------------------------------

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

        IF p_table_name IN ('profiles', 'site_finances') THEN
            RAISE EXCEPTION 'Only platform administrators can delete % records', p_table_name;
        END IF;

        v_target_office_id := v_effective_office_id;
    ELSE
        v_target_office_id := COALESCE(p_user_id, v_effective_office_id);
    END IF;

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

    IF p_table_name = 'profiles' THEN
        SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id::TEXT = p_record_id) INTO v_row_exists;
        v_tombstone_user_id := COALESCE(p_user_id, v_target_office_id);
    ELSIF p_table_name = 'assistants' THEN
        SELECT EXISTS (
            SELECT 1 FROM public.assistants WHERE name = p_record_id AND user_id = v_target_office_id
        ) INTO v_row_exists;
        v_tombstone_user_id := v_target_office_id;
    ELSIF p_table_name = 'voice_tasks' THEN
        SELECT EXISTS (
            SELECT 1 FROM public.voice_tasks WHERE id::TEXT = p_record_id AND (v_is_admin OR sender_id = v_caller_id)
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
        SELECT EXISTS (SELECT 1 FROM public.site_finances WHERE id::TEXT = p_record_id) INTO v_row_exists;
        v_tombstone_user_id := COALESCE(v_target_office_id, v_caller_id);
    ELSE
        EXECUTE format(
            'SELECT EXISTS (SELECT 1 FROM public.%I WHERE id::TEXT = $1 AND user_id = $2)',
            p_table_name
        ) INTO v_row_exists USING p_record_id, v_target_office_id;
        v_tombstone_user_id := v_target_office_id;
    END IF;

    IF NOT v_row_exists AND NOT v_is_admin THEN
        IF p_table_name = 'voice_tasks' THEN
            SELECT EXISTS (SELECT 1 FROM public.voice_tasks WHERE id::TEXT = p_record_id) INTO v_other_office_exists;
        ELSIF p_table_name = 'voice_task_recipients' THEN
            SELECT EXISTS (SELECT 1 FROM public.voice_task_recipients WHERE id::TEXT = p_record_id) INTO v_other_office_exists;
        ELSIF p_table_name <> 'assistants' THEN
            EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE id::TEXT = $1)', p_table_name)
                INTO v_other_office_exists USING p_record_id;
        END IF;

        IF v_other_office_exists THEN
            RAISE EXCEPTION 'Unauthorized deletion attempt: record belongs to another office';
        END IF;

        SELECT EXISTS (
            SELECT 1 FROM public.sync_deletions
            WHERE table_name = p_table_name AND record_id = p_record_id AND user_id = v_tombstone_user_id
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
            'deleted_at', v_deleted_at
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
            'deleted_at', v_deleted_at
        );
    END IF;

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

    IF p_table_name <> 'profiles' THEN
        INSERT INTO public.sync_deletions (table_name, record_id, user_id, deleted_at)
        VALUES (p_table_name, p_record_id, v_tombstone_user_id, v_deleted_at);
        v_logged_count := v_logged_count + 1;
    END IF;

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
        RAISE EXCEPTION 'Atomic delete failed: target row missing on delete for %:%', p_table_name, p_record_id;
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


-- ----------------------------------------------------------------------------
-- الخطوة 3: الفهارس المركبة الآمنة للإنتاج (CREATE INDEX CONCURRENTLY IF NOT EXISTS)
-- ملاحظة هامة: يجب تشغيل هذه الأوامر بشكل مستقل خارج أي كتلة BEGIN/COMMIT أو DO $$
-- لأن محرك PostgreSQL يمنع تشغيل CONCURRENTLY داخل المعاملات.
-- ----------------------------------------------------------------------------

-- 1. الموكلين (Clients)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_clients_user_updated_id
    ON public.clients (user_id, updated_at, id);

-- 2. القضايا (Cases)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_cases_user_updated_id
    ON public.cases (user_id, updated_at, id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_cases_client_id
    ON public.cases (client_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_cases_active_partial
    ON public.cases (user_id, updated_at)
    WHERE status != 'closed';

-- 3. المراحل القضائية (Stages)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_stages_user_updated_id
    ON public.stages (user_id, updated_at, id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_stages_case_id
    ON public.stages (case_id);

-- 4. الجلسات (Sessions)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_sessions_user_updated_id
    ON public.sessions (user_id, updated_at, id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_sessions_stage_id
    ON public.sessions (stage_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_sessions_assignee_updated
    ON public.sessions (user_id, assignee, updated_at)
    WHERE assignee IS NOT NULL;

-- 5. المهام الإدارية (Admin Tasks)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_admin_tasks_user_updated_id
    ON public.admin_tasks (user_id, updated_at, id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_admin_tasks_pending_partial
    ON public.admin_tasks (user_id, updated_at)
    WHERE completed = false;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_admin_tasks_assignee_updated
    ON public.admin_tasks (user_id, assignee, updated_at)
    WHERE assignee IS NOT NULL;

-- 6. المواعيد (Appointments)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_appointments_user_updated_id
    ON public.appointments (user_id, updated_at, id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_appointments_pending_partial
    ON public.appointments (user_id, updated_at)
    WHERE completed = false;

-- 7. الحركات المالية / المحاسبة (Accounting Entries)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_accounting_entries_user_updated_id
    ON public.accounting_entries (user_id, updated_at, id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_accounting_entries_client_case
    ON public.accounting_entries (client_id, case_id);

-- 8. الفواتير وعناصرها (Invoices & Items)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_invoices_user_updated_id
    ON public.invoices (user_id, updated_at, id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_invoice_items_user_updated_id
    ON public.invoice_items (user_id, updated_at, id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_invoice_items_invoice_id
    ON public.invoice_items (invoice_id);

-- 9. وثائق القضايا (Case Documents)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_case_documents_user_updated_id
    ON public.case_documents (user_id, updated_at, id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_case_documents_case_id
    ON public.case_documents (case_id);

-- 10. قائمة المساعدين (Assistants Lookup)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_assistants_user_updated_name
    ON public.assistants (user_id, updated_at, name);

-- 11. مالية الموقع / الإدارة (Site Finances)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_site_finances_user_updated_id
    ON public.site_finances (user_id, updated_at, id);

-- 12. ملفات المستخدمين والمساعدين (Profiles)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_profiles_lawyer_updated_id
    ON public.profiles (lawyer_id, updated_at, id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_profiles_id_updated_at
    ON public.profiles (id, updated_at);

-- 13. المهام الصوتية ومستلميها (Voice Tasks)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_voice_tasks_sender_updated_id
    ON public.voice_tasks (sender_id, updated_at, id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_voice_task_recipients_recipient_updated_id
    ON public.voice_task_recipients (recipient_id, updated_at, id);

-- 14. سجل الحذف التفاضلي (sync_deletions)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_sync_deletions_user_id_row
    ON public.sync_deletions (user_id, id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_sync_deletions_user_deleted_at_id
    ON public.sync_deletions (user_id, deleted_at, id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_sync_deletions_table_record
    ON public.sync_deletions (table_name, record_id);


-- ----------------------------------------------------------------------------
-- الخطوة 4: دوال مساعدة لسياسات الأمان على مستوى الصفوف (RLS Helper Functions)
-- ----------------------------------------------------------------------------

-- دالة للتحقق مما إذا كان المستخدم مديراً للنظام
CREATE OR REPLACE FUNCTION public.auth_is_admin()
RETURNS BOOLEAN AS $$
BEGIN
    RETURN EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = auth.uid() AND role = 'admin'
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public, pg_temp;

-- دالة لجلب هوية مالك المكتب (المحامي الأساسي) للمستخدم الحالي
CREATE OR REPLACE FUNCTION public.auth_effective_office_id()
RETURNS UUID AS $$
DECLARE
    v_lawyer_id UUID;
BEGIN
    SELECT lawyer_id INTO v_lawyer_id
    FROM public.profiles
    WHERE id = auth.uid();

    RETURN COALESCE(v_lawyer_id, auth.uid());
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public, pg_temp;

-- دالة للتحقق من صلاحية معينة للمساعد
CREATE OR REPLACE FUNCTION public.assistant_has_permission(perm_key TEXT)
RETURNS BOOLEAN AS $$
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

    -- إذا كان المستخدم محامياً صاحب مكتب معتمداً ونشطاً فله الصلاحية كاملة
    IF v_lawyer_id IS NULL THEN
        RETURN COALESCE(v_approved, FALSE) = TRUE AND COALESCE(v_active, TRUE) = TRUE;
    END IF;

    -- المساعد غير المعتمد أو غير النشط لا يملك صلاحية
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

    -- التحقق من المفتاح في كائن الصلاحيات
    RETURN COALESCE((v_perms ->> perm_key)::BOOLEAN, FALSE);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public, pg_temp;


-- ----------------------------------------------------------------------------
-- الخطوة 5: تفعيل وتحديث سياسات الأمان RLS على كافة جداول النظام
-- ----------------------------------------------------------------------------

-- تفعيل RLS على كافة الجداول
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounting_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.case_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_finances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sync_deletions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.voice_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.voice_task_recipients ENABLE ROW LEVEL SECURITY;

-- 1. جدول الملفات الشخصية (Profiles)
DROP POLICY IF EXISTS "profiles_select_policy" ON public.profiles;
CREATE POLICY "profiles_select_policy" ON public.profiles FOR SELECT USING (
    id = auth.uid() OR
    lawyer_id = auth.uid() OR
    lawyer_id = (SELECT p.lawyer_id FROM public.profiles p WHERE p.id = auth.uid()) OR
    public.auth_is_admin()
);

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

-- 2. جدول الموكلين (Clients)
DROP POLICY IF EXISTS "clients_office_policy" ON public.clients;
CREATE POLICY "clients_office_policy" ON public.clients FOR ALL USING (
    user_id = public.auth_effective_office_id() AND
    (user_id = auth.uid() OR public.assistant_has_permission('can_view_clients'))
);

-- 3. جدول القضايا (Cases)
DROP POLICY IF EXISTS "cases_office_policy" ON public.cases;
CREATE POLICY "cases_office_policy" ON public.cases FOR ALL USING (
    user_id = public.auth_effective_office_id() AND
    (user_id = auth.uid() OR public.assistant_has_permission('can_view_cases'))
);

-- 4. جدول المراحل (Stages)
DROP POLICY IF EXISTS "stages_office_policy" ON public.stages;
CREATE POLICY "stages_office_policy" ON public.stages FOR ALL USING (
    user_id = public.auth_effective_office_id() AND
    (user_id = auth.uid() OR public.assistant_has_permission('can_view_cases'))
);

-- 5. جدول الجلسات (Sessions)
DROP POLICY IF EXISTS "sessions_office_policy" ON public.sessions;
CREATE POLICY "sessions_office_policy" ON public.sessions FOR ALL USING (
    user_id = public.auth_effective_office_id() AND
    (
        user_id = auth.uid() OR
        (
            public.assistant_has_permission('can_view_sessions') AND
            (
                public.assistant_has_permission('only_assigned_tasks_and_sessions') IS NOT TRUE OR
                assignee = (SELECT full_name FROM public.profiles WHERE id = auth.uid())
            )
        )
    )
);

-- 6. جدول المهام الإدارية (Admin Tasks)
DROP POLICY IF EXISTS "admin_tasks_office_policy" ON public.admin_tasks;
CREATE POLICY "admin_tasks_office_policy" ON public.admin_tasks FOR ALL USING (
    user_id = public.auth_effective_office_id() AND
    (
        user_id = auth.uid() OR
        (
            public.assistant_has_permission('can_view_admin_tasks') AND
            (
                public.assistant_has_permission('only_assigned_tasks_and_sessions') IS NOT TRUE OR
                assignee = (SELECT full_name FROM public.profiles WHERE id = auth.uid())
            )
        )
    )
);

-- 7. جدول المواعيد (Appointments)
DROP POLICY IF EXISTS "appointments_office_policy" ON public.appointments;
CREATE POLICY "appointments_office_policy" ON public.appointments FOR ALL USING (
    user_id = public.auth_effective_office_id() AND
    (user_id = auth.uid() OR public.assistant_has_permission('can_view_agenda'))
);

-- 8. جدول المحاسبة والمالية (Accounting Entries)
DROP POLICY IF EXISTS "accounting_entries_office_policy" ON public.accounting_entries;
CREATE POLICY "accounting_entries_office_policy" ON public.accounting_entries FOR ALL USING (
    user_id = public.auth_effective_office_id() AND
    (user_id = auth.uid() OR public.assistant_has_permission('can_view_finance'))
);

-- 9. جدول الفواتير (Invoices)
DROP POLICY IF EXISTS "invoices_office_policy" ON public.invoices;
CREATE POLICY "invoices_office_policy" ON public.invoices FOR ALL USING (
    user_id = public.auth_effective_office_id() AND
    (user_id = auth.uid() OR public.assistant_has_permission('can_view_finance'))
);

-- 10. جدول عناصر الفواتير (Invoice Items)
DROP POLICY IF EXISTS "invoice_items_office_policy" ON public.invoice_items;
CREATE POLICY "invoice_items_office_policy" ON public.invoice_items FOR ALL USING (
    user_id = public.auth_effective_office_id() AND
    (user_id = auth.uid() OR public.assistant_has_permission('can_view_finance'))
);

-- 11. وثائق القضايا (Case Documents)
DROP POLICY IF EXISTS "case_documents_office_policy" ON public.case_documents;
CREATE POLICY "case_documents_office_policy" ON public.case_documents FOR ALL USING (
    user_id = public.auth_effective_office_id() AND
    (user_id = auth.uid() OR (public.assistant_has_permission('can_view_documents') AND public.assistant_has_permission('can_view_cases')))
);

-- 12. قائمة المساعدين (Assistants)
DROP POLICY IF EXISTS "assistants_office_policy" ON public.assistants;
CREATE POLICY "assistants_office_policy" ON public.assistants FOR ALL USING (
    user_id = public.auth_effective_office_id()
);

-- 13. مالية الموقع (Site Finances)
DROP POLICY IF EXISTS "site_finances_admin_policy" ON public.site_finances;
CREATE POLICY "site_finances_admin_policy" ON public.site_finances FOR ALL USING (
    public.auth_is_admin()
);

-- 14. سجل الحذف التفاضلي (sync_deletions) - القراءة لأعضاء المكتب والكتابة محصورة بالمدير أو atomic_delete_sync_record
DROP POLICY IF EXISTS "sync_deletions_office_policy" ON public.sync_deletions;
DROP POLICY IF EXISTS "sync_deletions_select_policy" ON public.sync_deletions;
DROP POLICY IF EXISTS "sync_deletions_admin_write_policy" ON public.sync_deletions;
CREATE POLICY "sync_deletions_select_policy" ON public.sync_deletions FOR SELECT USING (
    public.auth_is_admin() OR user_id = public.auth_effective_office_id()
);
CREATE POLICY "sync_deletions_admin_write_policy" ON public.sync_deletions FOR ALL USING (
    public.auth_is_admin()
) WITH CHECK (
    public.auth_is_admin()
);

-- 15. المهام الصوتية (Voice Tasks)
DROP POLICY IF EXISTS "voice_tasks_access_policy" ON public.voice_tasks;
CREATE POLICY "voice_tasks_access_policy" ON public.voice_tasks FOR ALL USING (
    sender_id = auth.uid() OR
    EXISTS (
        SELECT 1 FROM public.voice_task_recipients r
        WHERE r.voice_task_id = voice_tasks.id AND r.recipient_id = auth.uid()
    )
);

-- 16. مستلمي المهام الصوتية (Voice Task Recipients)
DROP POLICY IF EXISTS "voice_task_recipients_access_policy" ON public.voice_task_recipients;
CREATE POLICY "voice_task_recipients_access_policy" ON public.voice_task_recipients FOR ALL USING (
    recipient_id = auth.uid() OR
    EXISTS (
        SELECT 1 FROM public.voice_tasks t
        WHERE t.id = voice_task_recipients.voice_task_id AND t.sender_id = auth.uid()
    )
);

NOTIFY pgrst, 'reload schema';

