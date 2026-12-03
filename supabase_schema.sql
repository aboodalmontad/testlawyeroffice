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
    is_approved,
    is_active,
    mobile_verified,
    trial_used,
    otp_code,
    otp_expires_at,
    subscription_start_date,
    subscription_end_date,
    role,
    lawyer_id,
    permissions,
    admin_tasks_layout,
    created_at,
    updated_at
FROM public.profiles;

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
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Generic Policy: Users can access their office data
-- We apply this to all data tables with explicit INSERT/UPDATE support
DO $$ 
DECLARE 
    t TEXT;
    tables TEXT[] := ARRAY['clients', 'cases', 'stages', 'sessions', 'admin_tasks', 'appointments', 'accounting_entries', 'invoices', 'invoice_items', 'case_documents', 'assistants', 'sync_deletions'];
BEGIN
    FOREACH t IN ARRAY tables LOOP
        EXECUTE format('DROP POLICY IF EXISTS "Users can access their office data" ON public.%I', t);
        EXECUTE format('CREATE POLICY "Users can access their office data" ON public.%I 
                        FOR ALL USING (
                            public.is_admin() OR 
                            user_id = auth.uid() OR 
                            user_id = public.get_effective_owner_id() OR 
                            user_id IN (SELECT id FROM public.profiles WHERE lawyer_id = public.get_effective_owner_id() OR lawyer_id = auth.uid()) OR
                            auth.uid() IN (SELECT lawyer_id FROM public.profiles WHERE id = user_id)
                        )
                        WITH CHECK (
                            public.is_admin() OR 
                            user_id = auth.uid() OR 
                            user_id = public.get_effective_owner_id() OR 
                            user_id IN (SELECT id FROM public.profiles WHERE lawyer_id = public.get_effective_owner_id() OR lawyer_id = auth.uid()) OR
                            auth.uid() IN (SELECT lawyer_id FROM public.profiles WHERE id = user_id)
                        )', t);
    END LOOP;
END $$;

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

CREATE POLICY "Users can update their own profile or their assistants" ON public.profiles
    FOR UPDATE USING (id = auth.uid() OR public.is_admin() OR lawyer_id = auth.uid());

DROP POLICY IF EXISTS "Admins can manage site finances" ON public.site_finances;
CREATE POLICY "Admins can manage site finances" ON public.site_finances
    FOR ALL USING (public.is_admin());

DROP POLICY IF EXISTS "Access Own Office Audit Logs" ON public.audit_logs;
CREATE POLICY "Access Own Office Audit Logs" ON public.audit_logs
    FOR ALL USING (
        public.is_admin() OR
        user_id = auth.uid() OR
        office_id = public.get_effective_owner_id()
    )
    WITH CHECK (
        public.is_admin() OR
        user_id = auth.uid() OR
        office_id = public.get_effective_owner_id()
    );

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
BEGIN
    INSERT INTO public.profiles (id, full_name, role)
    VALUES (
        NEW.id, 
        NEW.raw_user_meta_data->>'full_name', 
        CASE 
            WHEN NEW.email IN ('nahwiabdo@gmail.com', 'avocat.nahwi@gmail.com', 'sy963958932922@email.com') THEN 'admin'
            ELSE 'user'
        END
    )
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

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
