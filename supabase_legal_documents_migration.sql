-- =============================================================================
-- Migration: Legal Policies, Versions, and User Consents for «مكتب المحامي»
-- Idempotent & safe to run on existing Supabase database without altering tables.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.legal_documents (
  doc_type TEXT PRIMARY KEY CHECK (doc_type IN ('privacy', 'terms')),
  title TEXT NOT NULL,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  active_version TEXT,
  last_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS public.legal_document_versions (
  id TEXT PRIMARY KEY,
  doc_type TEXT NOT NULL REFERENCES public.legal_documents(doc_type) ON DELETE CASCADE,
  version_number TEXT NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('draft', 'published', 'archived')) DEFAULT 'draft',
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by_name TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ,
  published_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  published_by_name TEXT NOT NULL DEFAULT '',
  UNIQUE (doc_type, version_number)
);

CREATE INDEX IF NOT EXISTS idx_legal_doc_versions_type_status
  ON public.legal_document_versions (doc_type, status, published_at DESC);

CREATE TABLE IF NOT EXISTS public.user_legal_consents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  user_name TEXT NOT NULL DEFAULT '',
  doc_type TEXT NOT NULL CHECK (doc_type IN ('privacy', 'terms')),
  version_number TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('accepted')) DEFAULT 'accepted',
  source TEXT NOT NULL DEFAULT 'signup',
  consented_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, doc_type, version_number)
);

CREATE INDEX IF NOT EXISTS idx_user_legal_consents_user
  ON public.user_legal_consents (user_id, doc_type);

CREATE INDEX IF NOT EXISTS idx_user_legal_consents_version
  ON public.user_legal_consents (doc_type, version_number, consented_at DESC);

-- Enable Row Level Security
ALTER TABLE public.legal_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.legal_document_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_legal_consents ENABLE ROW LEVEL SECURITY;

-- Helper check: platform super admin only
CREATE OR REPLACE FUNCTION public.is_platform_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND role = 'admin'
      AND lawyer_id IS NULL
      AND COALESCE(is_active, TRUE) = TRUE
  );
$$;

-- legal_documents policies
DROP POLICY IF EXISTS "Public read legal documents" ON public.legal_documents;
CREATE POLICY "Public read legal documents"
  ON public.legal_documents FOR SELECT
  USING (is_enabled = TRUE OR public.is_platform_admin());

DROP POLICY IF EXISTS "Admin manage legal documents" ON public.legal_documents;
CREATE POLICY "Admin manage legal documents"
  ON public.legal_documents FOR ALL
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

-- legal_document_versions policies
DROP POLICY IF EXISTS "Public read published legal versions" ON public.legal_document_versions;
CREATE POLICY "Public read published legal versions"
  ON public.legal_document_versions FOR SELECT
  USING (
    public.is_platform_admin()
    OR (
      status = 'published'
      AND is_active = TRUE
      AND EXISTS (
        SELECT 1 FROM public.legal_documents d
        WHERE d.doc_type = legal_document_versions.doc_type
          AND d.is_enabled = TRUE
      )
    )
  );

DROP POLICY IF EXISTS "Admin manage legal document versions" ON public.legal_document_versions;
CREATE POLICY "Admin manage legal document versions"
  ON public.legal_document_versions FOR ALL
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

-- user_legal_consents policies (append-only, immutable!)
DROP POLICY IF EXISTS "Users read own consents or admin reads all" ON public.user_legal_consents;
CREATE POLICY "Users read own consents or admin reads all"
  ON public.user_legal_consents FOR SELECT
  USING (auth.uid() = user_id OR public.is_platform_admin());

DROP POLICY IF EXISTS "Users insert own consent only" ON public.user_legal_consents;
CREATE POLICY "Users insert own consent only"
  ON public.user_legal_consents FOR INSERT
  WITH CHECK (auth.uid() = user_id AND status = 'accepted');

-- Intentionally NO UPDATE or DELETE policies on user_legal_consents
-- to guarantee an immutable audit trail of legal acceptances.

-- Seed initial metadata rows (safe no-op if already present)
INSERT INTO public.legal_documents (doc_type, title, is_enabled, active_version)
VALUES
  ('privacy', 'سياسة الخصوصية وحماية البيانات', TRUE, '1.0'),
  ('terms', 'شروط الاستخدام وإخلاء المسؤولية القانونية', TRUE, '1.0')
ON CONFLICT (doc_type) DO NOTHING;
