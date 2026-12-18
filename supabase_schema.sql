-- ==========================================
-- Lawyer Business Management System - Supabase Schema
-- ==========================================

-- 1. Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 2. Profiles Table (Extends Supabase Auth)
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID REFERENCES auth.users ON DELETE CASCADE PRIMARY KEY,
    full_name TEXT,
    mobile_number TEXT,
    is_approved BOOLEAN DEFAULT FALSE,
    is_active BOOLEAN DEFAULT TRUE,
    mobile_verified BOOLEAN DEFAULT FALSE,
    trial_used BOOLEAN DEFAULT FALSE,
    otp_code TEXT,
    otp_expires_at TIMESTAMPTZ,
    subscription_start_date TIMESTAMPTZ,
    subscription_end_date TIMESTAMPTZ,
    role TEXT DEFAULT 'user' CHECK (role IN ('user', 'admin')),
    lawyer_id UUID REFERENCES public.profiles(id), -- If this is an assistant, this points to their lawyer
    permissions JSONB, -- Custom permissions for assistants
    admin_tasks_layout TEXT DEFAULT 'vertical',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. Clients Table
CREATE TABLE IF NOT EXISTS public.clients (
    id TEXT PRIMARY KEY, -- Using TEXT to support local-first generated IDs
    name TEXT NOT NULL,
    contact_info TEXT,
    user_id UUID REFERENCES auth.users NOT NULL, -- The owner/lawyer ID
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. Cases Table
CREATE TABLE IF NOT EXISTS public.cases (
    id TEXT PRIMARY KEY,
    subject TEXT,
    client_id TEXT REFERENCES public.clients(id) ON DELETE CASCADE,
    client_name TEXT,
    opponent_name TEXT,
    fee_agreement TEXT,
    status TEXT DEFAULT 'active' CHECK (status IN ('active', 'closed', 'on_hold')),
    tasks JSONB DEFAULT '[]'::jsonb,
    notes JSONB DEFAULT '[]'::jsonb,
    user_id UUID REFERENCES auth.users NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 5. Stages Table
CREATE TABLE IF NOT EXISTS public.stages (
    id TEXT PRIMARY KEY,
    case_id TEXT REFERENCES public.cases(id) ON DELETE CASCADE,
    court TEXT,
    case_number TEXT,
    stage_year INTEGER,
    previous_stage_id TEXT,
    first_session_date TIMESTAMPTZ,
    decision_date TIMESTAMPTZ,
    decision_number TEXT,
    decision_summary TEXT,
    decision_notes TEXT,
    user_id UUID REFERENCES auth.users NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 6. Sessions Table
CREATE TABLE IF NOT EXISTS public.sessions (
    id TEXT PRIMARY KEY,
    stage_id TEXT REFERENCES public.stages(id) ON DELETE CASCADE,
    court TEXT,
    case_number TEXT,
    date TIMESTAMPTZ NOT NULL,
    client_name TEXT,
    opponent_name TEXT,
    postponement_reason TEXT,
    next_postponement_reason TEXT,
    is_postponed BOOLEAN DEFAULT FALSE,
    next_session_date TIMESTAMPTZ,
    assignee TEXT,
    stage_decision_date TIMESTAMPTZ,
    user_id UUID REFERENCES auth.users NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 7. Admin Tasks Table
CREATE TABLE IF NOT EXISTS public.admin_tasks (
    id TEXT PRIMARY KEY,
    task TEXT NOT NULL,
    due_date TIMESTAMPTZ,
    completed BOOLEAN DEFAULT FALSE,
    importance TEXT DEFAULT 'normal' CHECK (importance IN ('normal', 'important', 'urgent')),
    assignee TEXT,
    location TEXT,
    image_url TEXT,
    order_index INTEGER DEFAULT 0,
    task_type TEXT DEFAULT 'admin',
    user_id UUID REFERENCES auth.users NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 8. Appointments Table
CREATE TABLE IF NOT EXISTS public.appointments (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    time TEXT,
    date TIMESTAMPTZ NOT NULL,
    importance TEXT DEFAULT 'normal' CHECK (importance IN ('normal', 'important', 'urgent')),
    completed BOOLEAN DEFAULT FALSE,
    notified BOOLEAN DEFAULT FALSE,
    reminder_time_in_minutes INTEGER DEFAULT 15,
    assignee TEXT,
    user_id UUID REFERENCES auth.users NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 9. Accounting Entries Table
CREATE TABLE IF NOT EXISTS public.accounting_entries (
    id TEXT PRIMARY KEY,
    type TEXT CHECK (type IN ('income', 'expense')),
    amount DECIMAL(12, 2) NOT NULL,
    date TIMESTAMPTZ NOT NULL,
    description TEXT,
    client_id TEXT,
    case_id TEXT,
    client_name TEXT,
    user_id UUID REFERENCES auth.users NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 10. Invoices Table
CREATE TABLE IF NOT EXISTS public.invoices (
    id TEXT PRIMARY KEY,
    client_id TEXT,
    client_name TEXT,
    case_id TEXT,
    case_subject TEXT,
    issue_date TIMESTAMPTZ DEFAULT NOW(),
    due_date TIMESTAMPTZ,
    tax_rate DECIMAL(5, 2) DEFAULT 0,
    discount DECIMAL(12, 2) DEFAULT 0,
    status TEXT DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'paid', 'overdue')),
    notes TEXT,
    user_id UUID REFERENCES auth.users NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 11. Invoice Items Table
CREATE TABLE IF NOT EXISTS public.invoice_items (
    id TEXT PRIMARY KEY,
    invoice_id TEXT REFERENCES public.invoices(id) ON DELETE CASCADE,
    description TEXT,
    amount DECIMAL(12, 2) NOT NULL,
    user_id UUID REFERENCES auth.users NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 12. Case Documents Table
CREATE TABLE IF NOT EXISTS public.case_documents (
    id TEXT PRIMARY KEY,
    case_id TEXT,
    user_id UUID REFERENCES auth.users NOT NULL,
    name TEXT NOT NULL,
    type TEXT,
    size INTEGER,
    added_at TIMESTAMPTZ DEFAULT NOW(),
    storage_path TEXT,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 13. Assistants List (Simple list for dropdowns)
CREATE TABLE IF NOT EXISTS public.assistants (
    name TEXT NOT NULL,
    user_id UUID REFERENCES auth.users NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY (name, user_id)
);

-- 14. Site Finances (Admin/Global)
CREATE TABLE IF NOT EXISTS public.site_finances (
    id BIGSERIAL PRIMARY KEY,
    user_id UUID REFERENCES auth.users,
    type TEXT CHECK (type IN ('income', 'expense')),
    payment_date TEXT,
    amount DECIMAL(12, 2) NOT NULL,
    description TEXT,
    payment_method TEXT,
    category TEXT,
    profile_full_name TEXT,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 15. Sync Deletions (Crucial for offline sync)
CREATE TABLE IF NOT EXISTS public.sync_deletions (
    id BIGSERIAL PRIMARY KEY,
    table_name TEXT NOT NULL,
    record_id TEXT NOT NULL,
    user_id UUID REFERENCES auth.users NOT NULL,
    deleted_at TIMESTAMPTZ DEFAULT NOW()
);

-- 16. Audit Logs (Activity History)
CREATE TABLE IF NOT EXISTS public.audit_logs (
    id BIGSERIAL PRIMARY KEY,
    office_id UUID,
    user_id UUID NOT NULL,
    user_name TEXT,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT,
    details TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_office_id ON public.audit_logs (office_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON public.audit_logs (created_at DESC);

-- Ensure columns exist on pre-existing databases
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS trial_used BOOLEAN DEFAULT FALSE;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS admin_tasks_layout TEXT DEFAULT 'vertical';
ALTER TABLE public.cases ADD COLUMN IF NOT EXISTS client_name TEXT;
ALTER TABLE public.cases ADD COLUMN IF NOT EXISTS tasks JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.cases ADD COLUMN IF NOT EXISTS notes JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.stages ADD COLUMN IF NOT EXISTS stage_year INTEGER;
ALTER TABLE public.stages ADD COLUMN IF NOT EXISTS previous_stage_id TEXT;
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS stage_decision_date TIMESTAMPTZ;
ALTER TABLE public.admin_tasks ADD COLUMN IF NOT EXISTS image_url TEXT;
ALTER TABLE public.admin_tasks ADD COLUMN IF NOT EXISTS order_index INTEGER DEFAULT 0;
ALTER TABLE public.admin_tasks ADD COLUMN IF NOT EXISTS task_type TEXT DEFAULT 'admin';
ALTER TABLE public.site_finances ADD COLUMN IF NOT EXISTS profile_full_name TEXT;
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS office_id UUID;
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS user_name TEXT;

-- 17. Public Profiles View (To avoid RLS recursion issues if any remain)
DROP VIEW IF EXISTS public.public_profiles_view;
CREATE OR REPLACE VIEW public.public_profiles_view AS
SELECT 
    id,
    full_name,
    mobile_number,
    role,
    lawyer_id,
    subscription_end_date
FROM public.profiles
WHERE (role = 'admin' OR is_approved = true) AND lawyer_id IS NULL;

GRANT SELECT ON public.public_profiles_view TO anon, authenticated;

-- ==========================================
-- ROW LEVEL SECURITY (RLS) POLICIES
-- ==========================================

-- Enable RLS on all tables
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
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- Helper function to check if the user is an admin
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN AS $$
BEGIN
    RETURN EXISTS (
        SELECT 1 FROM public.profiles 
        WHERE id = auth.uid() AND role = 'admin'
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Helper function to get the effective owner ID (Lawyer ID)
CREATE OR REPLACE FUNCTION public.get_effective_owner_id()
RETURNS UUID AS $$
DECLARE
    lawyer_id_val UUID;
BEGIN
    SELECT lawyer_id INTO lawyer_id_val FROM public.profiles WHERE id = auth.uid();
    RETURN COALESCE(lawyer_id_val, auth.uid());
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.get_my_permissions()
RETURNS JSONB AS $$
BEGIN
    RETURN COALESCE((SELECT permissions FROM public.profiles WHERE id = auth.uid()), '{}'::jsonb);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.is_assistant_user()
RETURNS BOOLEAN AS $$
BEGIN
    RETURN EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = auth.uid() AND lawyer_id IS NOT NULL AND role <> 'admin'
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.is_approved_office_member()
RETURNS BOOLEAN AS $$
BEGIN
    RETURN EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = auth.uid()
          AND (
              role = 'admin'
              OR (COALESCE(is_approved, FALSE) = TRUE AND COALESCE(is_active, TRUE) = TRUE)
          )
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.can_assistant_access_office()
RETURNS BOOLEAN AS $$
DECLARE
    perms JSONB;
    has_any BOOLEAN := FALSE;
BEGIN
    IF public.is_admin() THEN
        RETURN TRUE;
    END IF;
    IF NOT public.is_approved_office_member() THEN
        RETURN FALSE;
    END IF;
    IF NOT public.is_assistant_user() THEN
        RETURN TRUE;
    END IF;
    perms := public.get_my_permissions();
    IF perms ? 'permissions' AND jsonb_typeof(perms->'permissions') = 'object' THEN
        perms := perms->'permissions';
    END IF;
    IF perms IS NULL OR jsonb_typeof(perms) <> 'object' OR perms = '{}'::jsonb THEN
        RETURN FALSE;
    END IF;
    IF COALESCE((perms ->> 'office_approved')::boolean, TRUE) = FALSE THEN
        RETURN FALSE;
    END IF;
    SELECT EXISTS (
        SELECT 1
        FROM jsonb_each_text(perms) AS kv(k, v)
        WHERE kv.k LIKE 'can\_%' ESCAPE '\' AND lower(COALESCE(kv.v, 'false')) = 'true'
    ) INTO has_any;
    RETURN has_any;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.has_assistant_permission(perm_key TEXT, default_val BOOLEAN DEFAULT FALSE)
RETURNS BOOLEAN AS $$
DECLARE
    perms JSONB;
BEGIN
    IF NOT public.can_assistant_access_office() THEN
        RETURN FALSE;
    END IF;
    IF NOT public.is_assistant_user() THEN
        RETURN TRUE;
    END IF;
    perms := public.get_my_permissions();
    IF perms ? 'permissions' AND jsonb_typeof(perms->'permissions') = 'object' THEN
        perms := perms->'permissions';
    END IF;
    IF perms IS NULL OR jsonb_typeof(perms) <> 'object' OR perms = '{}'::jsonb THEN
        RETURN FALSE;
    END IF;
    IF perms ? perm_key THEN
        RETURN COALESCE((perms ->> perm_key)::boolean, FALSE);
    END IF;
    RETURN default_val;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.is_only_assigned_restricted()
RETURNS BOOLEAN AS $$
DECLARE
    perms JSONB;
BEGIN
    IF NOT public.is_assistant_user() THEN
        RETURN FALSE;
    END IF;
    perms := public.get_my_permissions();
    IF perms ? 'permissions' AND jsonb_typeof(perms->'permissions') = 'object' THEN
        perms := perms->'permissions';
    END IF;
    RETURN COALESCE((perms ->> 'only_assigned_tasks_and_sessions')::boolean, FALSE);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.is_assigned_to_current_user(target_assignee TEXT)
RETURNS BOOLEAN AS $$
DECLARE
    my_name TEXT;
    norm_target TEXT;
BEGIN
    SELECT btrim(regexp_replace(COALESCE(full_name, ''), '\s+', ' ', 'g'))
    INTO my_name
    FROM public.profiles WHERE id = auth.uid();

    norm_target := btrim(regexp_replace(COALESCE(target_assignee, ''), '\s+', ' ', 'g'));
    IF norm_target = '' OR norm_target IN ('بدون تخصيص', 'الجميع') THEN
        RETURN FALSE;
    END IF;
    IF my_name IS NULL OR my_name = '' THEN
        RETURN FALSE;
    END IF;
    RETURN lower(norm_target) = lower(my_name) OR norm_target = auth.uid()::text;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Generic Policy for base office tables (requires manager approval and explicit permissions for assistants)
DO $$ 
DECLARE 
    t TEXT;
    tables TEXT[] := ARRAY['appointments', 'accounting_entries', 'invoices', 'invoice_items', 'case_documents', 'assistants', 'sync_deletions'];
BEGIN
    FOREACH t IN ARRAY tables LOOP
        EXECUTE format('DROP POLICY IF EXISTS "Users can access their office data" ON public.%I', t);
        EXECUTE format('CREATE POLICY "Users can access their office data" ON public.%I 
                        FOR ALL USING (
                            public.is_admin() OR (
                                (user_id = auth.uid() OR user_id = public.get_effective_owner_id())
                                AND public.can_assistant_access_office()
                            )
                        )
                        WITH CHECK (
                            public.is_admin() OR (
                                (user_id = auth.uid() OR user_id = public.get_effective_owner_id())
                                AND public.can_assistant_access_office()
                            )
                        )', t);
    END LOOP;
END $$;

-- Strict scoped policies for clients, cases, stages, sessions, and admin_tasks
DO $$
DECLARE
    t TEXT;
    scoped_tables TEXT[] := ARRAY['clients', 'cases', 'stages', 'sessions', 'admin_tasks'];
BEGIN
    FOREACH t IN ARRAY scoped_tables LOOP
        EXECUTE format('DROP POLICY IF EXISTS "Users can access their office data" ON public.%I', t);
        EXECUTE format('DROP POLICY IF EXISTS "Scoped Read Policy" ON public.%I', t);
        EXECUTE format('DROP POLICY IF EXISTS "Scoped Write Policy" ON public.%I', t);
        EXECUTE format('DROP POLICY IF EXISTS "Scoped Update Policy" ON public.%I', t);
        EXECUTE format('DROP POLICY IF EXISTS "Scoped Delete Policy" ON public.%I', t);
    END LOOP;
END $$;

CREATE POLICY "Scoped Read Policy" ON public.clients FOR SELECT USING (
    public.is_admin() OR (user_id = public.get_effective_owner_id() AND public.has_assistant_permission('can_view_clients', false))
);
CREATE POLICY "Scoped Write Policy" ON public.clients FOR ALL USING (
    public.is_admin() OR (user_id = public.get_effective_owner_id() AND public.has_assistant_permission('can_view_clients', false))
) WITH CHECK (
    public.is_admin() OR (user_id = public.get_effective_owner_id() AND public.has_assistant_permission('can_view_clients', false))
);

CREATE POLICY "Scoped Read Policy" ON public.cases FOR SELECT USING (
    public.is_admin() OR (user_id = public.get_effective_owner_id() AND public.has_assistant_permission('can_view_clients', false) AND public.has_assistant_permission('can_view_cases', false))
);
CREATE POLICY "Scoped Write Policy" ON public.cases FOR ALL USING (
    public.is_admin() OR (user_id = public.get_effective_owner_id() AND public.has_assistant_permission('can_view_clients', false) AND public.has_assistant_permission('can_view_cases', false))
) WITH CHECK (
    public.is_admin() OR (user_id = public.get_effective_owner_id() AND public.has_assistant_permission('can_view_clients', false) AND public.has_assistant_permission('can_view_cases', false))
);

CREATE POLICY "Scoped Read Policy" ON public.stages FOR SELECT USING (
    public.is_admin() OR (user_id = public.get_effective_owner_id() AND public.has_assistant_permission('can_view_clients', false) AND public.has_assistant_permission('can_view_cases', false))
);
CREATE POLICY "Scoped Write Policy" ON public.stages FOR ALL USING (
    public.is_admin() OR (user_id = public.get_effective_owner_id() AND public.has_assistant_permission('can_view_clients', false) AND public.has_assistant_permission('can_view_cases', false))
) WITH CHECK (
    public.is_admin() OR (user_id = public.get_effective_owner_id() AND public.has_assistant_permission('can_view_clients', false) AND public.has_assistant_permission('can_view_cases', false))
);

CREATE POLICY "Scoped Read Policy" ON public.admin_tasks FOR SELECT USING (
    public.is_admin() OR (
        user_id = public.get_effective_owner_id()
        AND public.has_assistant_permission('can_view_admin_tasks', false)
        AND (NOT public.is_only_assigned_restricted() OR public.is_assigned_to_current_user(assignee))
    )
);
CREATE POLICY "Scoped Write Policy" ON public.admin_tasks FOR INSERT WITH CHECK (
    public.is_admin() OR (
        user_id = public.get_effective_owner_id()
        AND public.has_assistant_permission('can_add_admin_task', false)
        AND (NOT public.is_only_assigned_restricted() OR public.is_assigned_to_current_user(assignee))
    )
);
CREATE POLICY "Scoped Update Policy" ON public.admin_tasks FOR UPDATE USING (
    public.is_admin() OR (
        user_id = public.get_effective_owner_id()
        AND public.has_assistant_permission('can_view_admin_tasks', false)
        AND (NOT public.is_only_assigned_restricted() OR public.is_assigned_to_current_user(assignee))
    )
) WITH CHECK (
    public.is_admin() OR (
        user_id = public.get_effective_owner_id()
        AND public.has_assistant_permission('can_view_admin_tasks', false)
        AND (NOT public.is_only_assigned_restricted() OR public.is_assigned_to_current_user(assignee))
    )
);
CREATE POLICY "Scoped Delete Policy" ON public.admin_tasks FOR DELETE USING (
    public.is_admin() OR (
        user_id = public.get_effective_owner_id()
        AND public.has_assistant_permission('can_delete_admin_task', false)
        AND (NOT public.is_only_assigned_restricted() OR public.is_assigned_to_current_user(assignee))
    )
);

CREATE POLICY "Scoped Read Policy" ON public.sessions FOR SELECT USING (
    public.is_admin() OR (
        user_id = public.get_effective_owner_id()
        AND public.has_assistant_permission('can_view_sessions', false)
        AND (NOT public.is_only_assigned_restricted() OR public.is_assigned_to_current_user(assignee))
    )
);
CREATE POLICY "Scoped Write Policy" ON public.sessions FOR INSERT WITH CHECK (
    public.is_admin() OR (
        user_id = public.get_effective_owner_id()
        AND (
            public.has_assistant_permission('can_add_session', false)
            OR public.has_assistant_permission('can_postpone_session', false)
        )
        AND (NOT public.is_only_assigned_restricted() OR public.is_assigned_to_current_user(assignee))
    )
);
CREATE POLICY "Scoped Update Policy" ON public.sessions FOR UPDATE USING (
    public.is_admin() OR (
        user_id = public.get_effective_owner_id()
        AND (
            public.has_assistant_permission('can_view_sessions', false)
            OR public.has_assistant_permission('can_postpone_session', false)
        )
        AND (NOT public.is_only_assigned_restricted() OR public.is_assigned_to_current_user(assignee))
    )
) WITH CHECK (
    public.is_admin() OR (
        user_id = public.get_effective_owner_id()
        AND (
            public.has_assistant_permission('can_view_sessions', false)
            OR public.has_assistant_permission('can_postpone_session', false)
        )
        AND (NOT public.is_only_assigned_restricted() OR public.is_assigned_to_current_user(assignee))
    )
);
CREATE POLICY "Scoped Delete Policy" ON public.sessions FOR DELETE USING (
    public.is_admin() OR (
        user_id = public.get_effective_owner_id()
        AND public.has_assistant_permission('can_delete_session', false)
        AND (NOT public.is_only_assigned_restricted() OR public.is_assigned_to_current_user(assignee))
    )
);

-- Special Policy for Profiles
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
DO $$ 
DECLARE 
    pol RECORD;
BEGIN 
    FOR pol IN (SELECT policyname FROM pg_policies WHERE tablename = 'profiles' AND schemaname = 'public') LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.profiles', pol.policyname);
    END LOOP;
END $$;

CREATE POLICY "Profiles are viewable by everyone" ON public.profiles
    FOR SELECT USING (true);

CREATE POLICY "Users can insert their own profile" ON public.profiles
    FOR INSERT WITH CHECK (id = auth.uid() OR public.is_admin());

CREATE POLICY "Users can update their own profile or their assistants" ON public.profiles
    FOR UPDATE USING (id = auth.uid() OR public.is_admin() OR lawyer_id = auth.uid());

DROP POLICY IF EXISTS "Admins can manage site finances" ON public.site_finances;
CREATE POLICY "Admins can manage site finances" ON public.site_finances
    FOR ALL USING (public.is_admin());

DROP POLICY IF EXISTS "Access Own Office Audit Logs" ON public.audit_logs;
CREATE POLICY "Access Own Office Audit Logs" ON public.audit_logs
    FOR ALL USING (
        public.is_admin() OR (
            (user_id = auth.uid() OR office_id = public.get_effective_owner_id())
            AND public.can_assistant_access_office()
        )
    )
    WITH CHECK (
        public.is_admin() OR (
            (user_id = auth.uid() OR office_id = public.get_effective_owner_id())
            AND public.can_assistant_access_office()
        )
    );

-- ==========================================
-- SYNC ASSISTANT PROFILES TO DROPDOWN & PROTECT PRIVILEGES
-- ==========================================

CREATE OR REPLACE FUNCTION public.sync_assistant_profile_to_dropdown()
RETURNS TRIGGER AS $$
DECLARE
    clean_name TEXT;
    perms JSONB;
    has_any BOOLEAN := FALSE;
BEGIN
    IF NEW.lawyer_id IS NOT NULL
       AND COALESCE(NEW.role, 'user') <> 'admin'
       AND COALESCE(NEW.is_approved, FALSE) = TRUE
       AND COALESCE(NEW.is_active, TRUE) = TRUE THEN
        perms := NEW.permissions;
        IF perms IS NOT NULL AND jsonb_typeof(perms) = 'object' THEN
            IF perms ? 'permissions' AND jsonb_typeof(perms->'permissions') = 'object' THEN
                perms := perms->'permissions';
            END IF;
            IF COALESCE((perms ->> 'office_approved')::boolean, TRUE) = TRUE THEN
                SELECT EXISTS (
                    SELECT 1
                    FROM jsonb_each_text(perms) AS kv(k, v)
                    WHERE kv.k LIKE 'can\_%' ESCAPE '\' AND lower(COALESCE(kv.v, 'false')) = 'true'
                ) INTO has_any;
                IF has_any THEN
                    clean_name := btrim(regexp_replace(COALESCE(NEW.full_name, ''), '\s+', ' ', 'g'));
                    IF clean_name <> '' AND clean_name <> 'بدون تخصيص' THEN
                        INSERT INTO public.assistants (name, user_id, updated_at)
                        VALUES (clean_name, NEW.lawyer_id, NOW())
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
SELECT DISTINCT btrim(regexp_replace(COALESCE(p.full_name, ''), '\s+', ' ', 'g')), p.lawyer_id, NOW()
FROM public.profiles p
WHERE p.lawyer_id IS NOT NULL
  AND COALESCE(p.role, 'user') <> 'admin'
  AND COALESCE(p.is_approved, FALSE) = TRUE
  AND COALESCE(p.is_active, TRUE) = TRUE
  AND btrim(COALESCE(p.full_name, '')) <> ''
  AND btrim(COALESCE(p.full_name, '')) <> 'بدون تخصيص'
  AND p.permissions IS NOT NULL
  AND jsonb_typeof(p.permissions) = 'object'
  AND COALESCE(((CASE WHEN p.permissions ? 'permissions' THEN p.permissions->'permissions' ELSE p.permissions END) ->> 'office_approved')::boolean, TRUE) = TRUE
  AND EXISTS (
      SELECT 1
      FROM jsonb_each_text(CASE WHEN p.permissions ? 'permissions' THEN p.permissions->'permissions' ELSE p.permissions END) AS kv(k, v)
      WHERE kv.k LIKE 'can\_%' ESCAPE '\' AND lower(COALESCE(kv.v, 'false')) = 'true'
  )
ON CONFLICT (name, user_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.protect_assistant_privilege_fields()
RETURNS TRIGGER AS $$
BEGIN
    IF current_user IN ('postgres', 'supabase_admin')
       OR current_setting('role', true) = 'service_role'
       OR public.is_admin() THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW.lawyer_id IS NOT NULL THEN
            NEW.is_approved := FALSE;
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
           AND NOT COALESCE(OLD.is_approved, FALSE)
           AND (
               NEW.permissions IS DISTINCT FROM OLD.permissions
               OR COALESCE(NEW.is_active, TRUE) IS DISTINCT FROM COALESCE(OLD.is_active, TRUE)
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

-- ==========================================
-- TRIGGERS FOR SYNC DELETIONS
-- ==========================================

CREATE OR REPLACE FUNCTION public.log_sync_deletion()
RETURNS TRIGGER AS $$
DECLARE
    target_user_id UUID;
BEGIN
    target_user_id := COALESCE(OLD.user_id, auth.uid());
    IF target_user_id IS NOT NULL THEN
        INSERT INTO public.sync_deletions (table_name, record_id, user_id)
        VALUES (TG_TABLE_NAME, OLD.id::text, target_user_id)
        ON CONFLICT DO NOTHING;
    END IF;
    RETURN OLD;
EXCEPTION WHEN OTHERS THEN
    -- Ensure deletions never fail due to background logging issues
    RETURN OLD;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Apply deletion trigger to all relevant tables
DO $$ 
DECLARE 
    t TEXT;
    tables TEXT[] := ARRAY['clients', 'cases', 'stages', 'sessions', 'admin_tasks', 'appointments', 'accounting_entries', 'invoices', 'case_documents'];
BEGIN
    FOREACH t IN ARRAY tables LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS %I_deletion_trigger ON public.%I', t, t);
        EXECUTE format('CREATE TRIGGER %I_deletion_trigger BEFORE DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.log_sync_deletion()', t, t);
    END LOOP;
END $$;

-- ==========================================
-- AUTOMATIC PROFILE CREATION
-- ==========================================

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
    meta_lawyer_id UUID;
    raw_mobile TEXT;
    raw_lawyer_mobile TEXT;
    lawyer_sub_end TIMESTAMPTZ;
    is_admin_email BOOLEAN;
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
        SELECT p.subscription_end_date INTO lawyer_sub_end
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
        CASE WHEN is_admin_email THEN TRUE ELSE FALSE END,
        TRUE,
        CASE WHEN is_admin_email OR meta_lawyer_id IS NOT NULL THEN TRUE ELSE FALSE END,
        FALSE,
        CASE WHEN meta_lawyer_id IS NOT NULL THEN '{"office_approved": false}'::jsonb ELSE NULL END,
        NOW(),
        COALESCE(lawyer_sub_end, NOW() + INTERVAL '45 days')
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
    target_user_id UUID,
    expected_email TEXT,
    p_full_name TEXT,
    p_mobile_number TEXT,
    p_lawyer_id UUID DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    auth_rec RECORD;
    resolved_lawyer_id UUID;
    lawyer_sub_end TIMESTAMPTZ;
    is_admin_email BOOLEAN;
    clean_name TEXT;
    clean_mobile TEXT;
BEGIN
    SELECT id, email, created_at, raw_user_meta_data
    INTO auth_rec
    FROM auth.users
    WHERE id = target_user_id;

    IF NOT FOUND OR lower(COALESCE(auth_rec.email, '')) <> lower(btrim(COALESCE(expected_email, ''))) THEN
        RAISE EXCEPTION 'بيانات الحساب غير متطابقة.';
    END IF;

    IF auth.uid() IS DISTINCT FROM target_user_id
       AND auth_rec.created_at < (NOW() - INTERVAL '15 minutes') THEN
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
        SELECT p.subscription_end_date INTO lawyer_sub_end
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
        CASE WHEN is_admin_email THEN TRUE ELSE FALSE END,
        TRUE,
        CASE WHEN is_admin_email OR resolved_lawyer_id IS NOT NULL THEN TRUE ELSE FALSE END,
        FALSE,
        CASE WHEN resolved_lawyer_id IS NOT NULL THEN '{"office_approved": false}'::jsonb ELSE NULL END,
        NOW(),
        COALESCE(lawyer_sub_end, NOW() + INTERVAL '45 days')
    )
    ON CONFLICT (id) DO UPDATE SET
        full_name = COALESCE(NULLIF(btrim(EXCLUDED.full_name), ''), public.profiles.full_name),
        mobile_number = COALESCE(NULLIF(btrim(EXCLUDED.mobile_number), ''), public.profiles.mobile_number),
        lawyer_id = CASE
            WHEN COALESCE(public.profiles.is_approved, FALSE) = FALSE AND public.profiles.lawyer_id IS NULL
            THEN EXCLUDED.lawyer_id
            ELSE public.profiles.lawyer_id
        END,
        permissions = CASE
            WHEN COALESCE(public.profiles.is_approved, FALSE) = FALSE AND public.profiles.permissions IS NULL AND EXCLUDED.lawyer_id IS NOT NULL
            THEN '{"office_approved": false}'::jsonb
            ELSE public.profiles.permissions
        END,
        updated_at = NOW();

    RETURN jsonb_build_object('success', true, 'id', target_user_id, 'lawyer_id', resolved_lawyer_id);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth;

GRANT EXECUTE ON FUNCTION public.register_pending_profile(UUID, TEXT, TEXT, TEXT, UUID) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.delete_user(user_id_to_delete UUID)
RETURNS JSONB AS $$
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

GRANT EXECUTE ON FUNCTION public.delete_user(UUID) TO authenticated;

-- ==========================================
-- Voice Tasks Tables (New Feature)
-- ==========================================

CREATE TABLE IF NOT EXISTS public.voice_tasks (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    sender_id UUID REFERENCES auth.users NOT NULL,
    title TEXT,
    storage_path TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.voice_task_recipients (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    voice_task_id UUID REFERENCES public.voice_tasks(id) ON DELETE CASCADE,
    recipient_id UUID REFERENCES auth.users NOT NULL,
    status TEXT DEFAULT 'pending',
    downloaded BOOLEAN DEFAULT FALSE,
    downloaded_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.voice_tasks ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE public.voice_task_recipients ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'pending';
ALTER TABLE public.voice_task_recipients ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- RLS Policies
ALTER TABLE public.voice_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.voice_task_recipients ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can access voice tasks they sent or received" ON public.voice_tasks;
CREATE POLICY "Users can access voice tasks they sent or received" ON public.voice_tasks
    FOR SELECT USING (
        sender_id = auth.uid() OR
        id IN (SELECT voice_task_id FROM public.voice_task_recipients WHERE recipient_id = auth.uid())
    );

DROP POLICY IF EXISTS "Users can create voice tasks" ON public.voice_tasks;
CREATE POLICY "Users can create voice tasks" ON public.voice_tasks
    FOR INSERT WITH CHECK (sender_id = auth.uid());

DROP POLICY IF EXISTS "Recipients can view their voice task statuses" ON public.voice_task_recipients;
CREATE POLICY "Recipients can view their voice task statuses" ON public.voice_task_recipients
    FOR SELECT USING (recipient_id = auth.uid());

DROP POLICY IF EXISTS "Users can update their own receipt status" ON public.voice_task_recipients;
CREATE POLICY "Users can update their own receipt status" ON public.voice_task_recipients
    FOR UPDATE USING (recipient_id = auth.uid());

-- Cleanup function (Scheduled job can call this)
CREATE OR REPLACE FUNCTION public.cleanup_expired_voice_tasks()
RETURNS void AS $$
BEGIN
    -- Delete voice tasks where it's > 48h old
    DELETE FROM public.voice_tasks
    WHERE created_at < NOW() - INTERVAL '48 hours';
    -- Recipients will be cascaded deleted
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ==========================================
-- REALTIME PUBLICATION FOR NOTIFICATIONS & SYNC
-- ==========================================
ALTER TABLE public.profiles REPLICA IDENTITY FULL;
DO $$
DECLARE
    rt_table TEXT;
    rt_tables TEXT[] := ARRAY[
        'profiles', 'clients', 'cases', 'stages', 'sessions',
        'admin_tasks', 'appointments', 'accounting_entries',
        'assistants', 'invoices', 'invoice_items', 'case_documents',
        'site_finances', 'sync_deletions', 'voice_tasks', 'voice_task_recipients'
    ];
    is_all_tables BOOLEAN;
BEGIN
    SELECT puballtables INTO is_all_tables FROM pg_publication WHERE pubname = 'supabase_realtime';
    IF NOT COALESCE(is_all_tables, FALSE) THEN
        FOREACH rt_table IN ARRAY rt_tables LOOP
            BEGIN
                EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', rt_table);
            EXCEPTION WHEN OTHERS THEN
                NULL;
            END;
        END LOOP;
    END IF;
END $$;

