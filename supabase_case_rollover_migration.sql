-- ============================================================================
-- Migration: Annual Case Rollover (تدوير الدعاوى السنوي)
-- Idempotent & production-safe script for existing Supabase deployments.
-- ============================================================================

-- 1. Add optional base_year on stages and case_year on sessions (preserving NULL for unrolled legacy data)
ALTER TABLE public.stages ADD COLUMN IF NOT EXISTS base_year INTEGER;
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS case_year INTEGER;

-- 2. Create stage_rollovers audit & uniqueness table
CREATE TABLE IF NOT EXISTS public.stage_rollovers (
    id TEXT PRIMARY KEY,
    user_id UUID REFERENCES auth.users NOT NULL,
    client_id TEXT REFERENCES public.clients(id) ON DELETE CASCADE,
    case_id TEXT REFERENCES public.cases(id) ON DELETE CASCADE,
    stage_id TEXT REFERENCES public.stages(id) ON DELETE CASCADE NOT NULL,
    old_case_number TEXT NOT NULL DEFAULT '',
    new_case_number TEXT NOT NULL,
    old_year INTEGER NOT NULL,
    new_year INTEGER NOT NULL,
    rolled_over_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    performed_by UUID REFERENCES auth.users,
    performed_by_name TEXT,
    affected_session_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    affected_session_count INTEGER NOT NULL DEFAULT 0,
    notes TEXT,
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT chk_stage_rollovers_years CHECK (new_year > old_year),
    CONSTRAINT uq_stage_rollovers_stage_year UNIQUE (stage_id, new_year)
);

-- 3. Performance & incremental sync indexes
CREATE INDEX IF NOT EXISTS idx_stage_rollovers_user_updated_id
    ON public.stage_rollovers (user_id, updated_at, id);

CREATE INDEX IF NOT EXISTS idx_stage_rollovers_stage_year
    ON public.stage_rollovers (stage_id, new_year);

CREATE INDEX IF NOT EXISTS idx_stages_base_year
    ON public.stages (user_id, base_year)
    WHERE base_year IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sessions_case_year
    ON public.sessions (stage_id, case_year)
    WHERE case_year IS NOT NULL;

-- 4. Monotonic updated_at trigger (reuses ensure_monotonic_updated_at if installed)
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

DROP TRIGGER IF EXISTS stage_rollovers_monotonic_updated_at_trg ON public.stage_rollovers;
CREATE TRIGGER stage_rollovers_monotonic_updated_at_trg
    BEFORE UPDATE ON public.stage_rollovers
    FOR EACH ROW EXECUTE FUNCTION public.ensure_monotonic_updated_at();

-- 5. Sync deletions logging trigger on stage_rollovers
DROP TRIGGER IF EXISTS stage_rollovers_deletion_trigger ON public.stage_rollovers;
DO $$
BEGIN
    IF to_regprocedure('public.log_sync_deletion()') IS NOT NULL THEN
        CREATE TRIGGER stage_rollovers_deletion_trigger
            BEFORE DELETE ON public.stage_rollovers
            FOR EACH ROW EXECUTE FUNCTION public.log_sync_deletion();
    END IF;
END $$;

-- 6. Row Level Security (RLS) policies aligned with office & assistant permissions
ALTER TABLE public.stage_rollovers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Scoped Read Policy" ON public.stage_rollovers;
DROP POLICY IF EXISTS "Scoped Insert Policy" ON public.stage_rollovers;
DROP POLICY IF EXISTS "Scoped Update Policy" ON public.stage_rollovers;
DROP POLICY IF EXISTS "Scoped Delete Policy" ON public.stage_rollovers;

CREATE POLICY "Scoped Read Policy" ON public.stage_rollovers FOR SELECT USING (
    public.is_admin()
    OR (
        user_id = public.get_effective_owner_id()
        AND public.has_assistant_permission('can_view_clients', false)
        AND public.has_assistant_permission('can_view_cases', false)
    )
);

CREATE POLICY "Scoped Insert Policy" ON public.stage_rollovers FOR INSERT WITH CHECK (
    public.is_admin()
    OR (
        user_id = public.get_effective_owner_id()
        AND public.has_assistant_permission('can_rollover_cases', false)
    )
);

CREATE POLICY "Scoped Update Policy" ON public.stage_rollovers FOR UPDATE USING (
    public.is_admin()
    OR (
        user_id = public.get_effective_owner_id()
        AND public.has_assistant_permission('can_rollover_cases', false)
    )
) WITH CHECK (
    public.is_admin()
    OR (
        user_id = public.get_effective_owner_id()
        AND public.has_assistant_permission('can_rollover_cases', false)
    )
);

CREATE POLICY "Scoped Delete Policy" ON public.stage_rollovers FOR DELETE USING (
    public.is_admin()
    OR (
        user_id = public.get_effective_owner_id()
        AND NOT public.is_assistant_user()
    )
);

-- 7. Add stage_rollovers to Realtime publication if selective mode is enabled
DO $$
DECLARE
    is_all_tables BOOLEAN;
BEGIN
    SELECT puballtables INTO is_all_tables FROM pg_publication WHERE pubname = 'supabase_realtime';
    IF NOT COALESCE(is_all_tables, FALSE) THEN
        BEGIN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.stage_rollovers;
        EXCEPTION WHEN OTHERS THEN
            NULL;
        END;
    END IF;
END $$;

-- 8. Reload PostgREST schema cache
NOTIFY pgrst, 'reload schema';
