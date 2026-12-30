-- ============================================================================
-- Lawyer Business Management System - Subscription Plans & Enforcement Migration
-- SAFE, ADDITIVE & IDEMPOTENT:
--   * Does NOT drop or rename any existing columns, tables, or user data.
--   * Preserves existing shared offices (lawyers with linked assistants) as
--     'law-office-team' so no assistant or office loses access.
--   * Preserves existing solo lawyers as 'solo-lawyer'.
--   * Preserves free trial (trial_used), OTP verification, and assistants system
--     (lawyer_id + permissions.office_approved + platform & lawyer approvals).
--   * Enforces subscription rules at DB level via triggers, RLS helpers & RPCs.
-- ============================================================================

-- 1. Additive columns on public.profiles
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS subscription_package_id TEXT,
    ADD COLUMN IF NOT EXISTS requested_subscription_package_id TEXT,
    ADD COLUMN IF NOT EXISTS subscription_status TEXT,
    ADD COLUMN IF NOT EXISTS subscription_account_limit INTEGER,
    ADD COLUMN IF NOT EXISTS subscription_requested_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS subscription_approved_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS subscription_rejection_reason TEXT;

-- Add safe CHECK constraints only if not already present
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'profiles_subscription_package_id_check'
    ) THEN
        ALTER TABLE public.profiles
            ADD CONSTRAINT profiles_subscription_package_id_check
            CHECK (
                subscription_package_id IS NULL
                OR subscription_package_id IN ('solo-lawyer', 'law-office-team')
            );
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'profiles_requested_subscription_package_id_check'
    ) THEN
        ALTER TABLE public.profiles
            ADD CONSTRAINT profiles_requested_subscription_package_id_check
            CHECK (
                requested_subscription_package_id IS NULL
                OR requested_subscription_package_id IN ('solo-lawyer', 'law-office-team')
            );
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'profiles_subscription_status_check'
    ) THEN
        ALTER TABLE public.profiles
            ADD CONSTRAINT profiles_subscription_status_check
            CHECK (
                subscription_status IS NULL
                OR subscription_status IN ('pending', 'active', 'expired', 'suspended', 'rejected')
            );
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'profiles_subscription_account_limit_check'
    ) THEN
        ALTER TABLE public.profiles
            ADD CONSTRAINT profiles_subscription_account_limit_check
            CHECK (
                subscription_account_limit IS NULL
                OR subscription_account_limit >= 1
            );
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_profiles_subscription_package_id
    ON public.profiles (subscription_package_id);
CREATE INDEX IF NOT EXISTS idx_profiles_subscription_status
    ON public.profiles (subscription_status);
CREATE INDEX IF NOT EXISTS idx_profiles_lawyer_id
    ON public.profiles (lawyer_id);

-- 2. Safe backward-compatible backfill for existing accounts
-- 2a. Existing lawyers who ALREADY have linked assistants -> keep as 'law-office-team'
UPDATE public.profiles p
SET
    subscription_package_id = 'law-office-team',
    subscription_account_limit = GREATEST(
        5,
        (
            SELECT COUNT(*)::integer
            FROM public.profiles a
            WHERE a.lawyer_id = p.id
              AND COALESCE(a.role, 'user') <> 'admin'
        ) + 1
    ),
    subscription_status = COALESCE(
        p.subscription_status,
        CASE
            WHEN COALESCE(p.is_approved, FALSE) = FALSE THEN 'pending'
            WHEN COALESCE(p.is_active, TRUE) = FALSE THEN 'suspended'
            WHEN p.subscription_end_date IS NOT NULL AND p.subscription_end_date::date < CURRENT_DATE THEN 'expired'
            ELSE 'active'
        END
    ),
    subscription_approved_at = CASE
        WHEN p.subscription_approved_at IS NULL AND COALESCE(p.is_approved, FALSE) = TRUE
            THEN COALESCE(p.created_at, NOW())
        ELSE p.subscription_approved_at
    END
WHERE p.lawyer_id IS NULL
  AND COALESCE(p.role, 'user') <> 'admin'
  AND p.subscription_package_id IS NULL
  AND EXISTS (
      SELECT 1 FROM public.profiles a
      WHERE a.lawyer_id = p.id
        AND COALESCE(a.role, 'user') <> 'admin'
  );

-- 2b. Existing lawyers without linked assistants -> assign 'solo-lawyer'
UPDATE public.profiles p
SET
    subscription_package_id = 'solo-lawyer',
    subscription_account_limit = COALESCE(p.subscription_account_limit, 1),
    subscription_status = COALESCE(
        p.subscription_status,
        CASE
            WHEN COALESCE(p.is_approved, FALSE) = FALSE THEN 'pending'
            WHEN COALESCE(p.is_active, TRUE) = FALSE THEN 'suspended'
            WHEN p.subscription_end_date IS NOT NULL AND p.subscription_end_date::date < CURRENT_DATE THEN 'expired'
            ELSE 'active'
        END
    ),
    subscription_approved_at = CASE
        WHEN p.subscription_approved_at IS NULL AND COALESCE(p.is_approved, FALSE) = TRUE
            THEN COALESCE(p.created_at, NOW())
        ELSE p.subscription_approved_at
    END
WHERE p.lawyer_id IS NULL
  AND COALESCE(p.role, 'user') <> 'admin'
  AND p.subscription_package_id IS NULL;

-- 2c. Ensure subscription_status is populated for any remaining lawyers that already had a package
UPDATE public.profiles p
SET subscription_status = CASE
    WHEN COALESCE(p.is_approved, FALSE) = FALSE THEN 'pending'
    WHEN COALESCE(p.is_active, TRUE) = FALSE THEN 'suspended'
    WHEN p.subscription_end_date IS NOT NULL AND p.subscription_end_date::date < CURRENT_DATE THEN 'expired'
    ELSE 'active'
END
WHERE p.lawyer_id IS NULL
  AND COALESCE(p.role, 'user') <> 'admin'
  AND p.subscription_status IS NULL;

-- 3. Authoritative helper functions for RLS & triggers
CREATE OR REPLACE FUNCTION public.get_office_effective_package(target_office_id UUID)
RETURNS TEXT AS $$
DECLARE
    pkg TEXT;
    has_assistants BOOLEAN;
BEGIN
    SELECT subscription_package_id INTO pkg
    FROM public.profiles
    WHERE id = target_office_id
      AND lawyer_id IS NULL;

    IF pkg IN ('solo-lawyer', 'law-office-team') THEN
        RETURN pkg;
    END IF;

    -- Backward compatibility for legacy records without explicit package
    SELECT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE lawyer_id = target_office_id
          AND COALESCE(role, 'user') <> 'admin'
    ) INTO has_assistants;

    IF has_assistants THEN
        RETURN 'law-office-team';
    END IF;

    RETURN 'solo-lawyer';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.get_office_account_limit(target_office_id UUID)
RETURNS INTEGER AS $$
DECLARE
    pkg TEXT;
    lim INTEGER;
    linked_count INTEGER;
BEGIN
    pkg := public.get_office_effective_package(target_office_id);
    IF pkg <> 'law-office-team' THEN
        RETURN 1;
    END IF;

    SELECT subscription_account_limit INTO lim
    FROM public.profiles
    WHERE id = target_office_id AND lawyer_id IS NULL;

    IF lim IS NOT NULL AND lim >= 2 THEN
        RETURN lim;
    END IF;

    SELECT COUNT(*)::integer INTO linked_count
    FROM public.profiles
    WHERE lawyer_id = target_office_id
      AND COALESCE(role, 'user') <> 'admin';

    RETURN GREATEST(5, linked_count + 1);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.get_office_active_account_count(target_office_id UUID)
RETURNS INTEGER AS $$
DECLARE
    active_assistants INTEGER := 0;
BEGIN
    SELECT COUNT(*)::integer INTO active_assistants
    FROM public.profiles p
    WHERE p.lawyer_id = target_office_id
      AND COALESCE(p.role, 'user') <> 'admin'
      AND COALESCE(p.is_approved, FALSE) = TRUE
      AND COALESCE(p.is_active, TRUE) = TRUE
      AND p.permissions IS NOT NULL
      AND jsonb_typeof(p.permissions) = 'object'
      AND COALESCE(((CASE WHEN p.permissions ? 'permissions' THEN p.permissions->'permissions' ELSE p.permissions END) ->> 'office_approved')::boolean, TRUE) = TRUE
      AND EXISTS (
          SELECT 1
          FROM jsonb_each_text(CASE WHEN p.permissions ? 'permissions' THEN p.permissions->'permissions' ELSE p.permissions END) AS kv(k, v)
          WHERE kv.k LIKE 'can\_%' ESCAPE '\' AND lower(COALESCE(kv.v, 'false')) = 'true'
      );

    -- Total accounts includes 1 main lawyer + accepted active assistants
    RETURN 1 + active_assistants;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.is_office_subscription_active(target_office_id UUID)
RETURNS BOOLEAN AS $$
DECLARE
    owner_rec RECORD;
BEGIN
    SELECT role, is_approved, is_active, subscription_status, subscription_end_date
    INTO owner_rec
    FROM public.profiles
    WHERE id = target_office_id;

    IF NOT FOUND THEN
        RETURN FALSE;
    END IF;

    IF owner_rec.role = 'admin' THEN
        RETURN TRUE;
    END IF;

    IF COALESCE(owner_rec.is_approved, FALSE) = FALSE THEN
        RETURN FALSE;
    END IF;

    IF COALESCE(owner_rec.is_active, TRUE) = FALSE THEN
        RETURN FALSE;
    END IF;

    IF owner_rec.subscription_status IN ('pending', 'expired', 'suspended', 'rejected') THEN
        RETURN FALSE;
    END IF;

    IF owner_rec.subscription_end_date IS NOT NULL
       AND owner_rec.subscription_end_date::date < CURRENT_DATE THEN
        RETURN FALSE;
    END IF;

    RETURN TRUE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 4. Update can_assistant_access_office() to enforce parent office subscription & group package
CREATE OR REPLACE FUNCTION public.can_assistant_access_office()
RETURNS BOOLEAN AS $$
DECLARE
    me RECORD;
    perms JSONB;
    has_any BOOLEAN := FALSE;
BEGIN
    IF public.is_admin() THEN
        RETURN TRUE;
    END IF;

    SELECT id, role, lawyer_id, is_approved, is_active, permissions
    INTO me
    FROM public.profiles
    WHERE id = auth.uid();

    IF NOT FOUND THEN
        RETURN FALSE;
    END IF;

    IF COALESCE(me.is_approved, FALSE) = FALSE OR COALESCE(me.is_active, TRUE) = FALSE THEN
        RETURN FALSE;
    END IF;

    -- Main lawyer: check own office subscription status
    IF me.lawyer_id IS NULL THEN
        RETURN public.is_office_subscription_active(me.id);
    END IF;

    -- Assistant: parent office MUST be active AND on 'law-office-team' package
    IF NOT public.is_office_subscription_active(me.lawyer_id) THEN
        RETURN FALSE;
    END IF;

    IF public.get_office_effective_package(me.lawyer_id) <> 'law-office-team' THEN
        RETURN FALSE;
    END IF;

    -- Existing assistant approval & permissions check
    perms := me.permissions;
    IF perms IS NOT NULL AND perms ? 'permissions' AND jsonb_typeof(perms->'permissions') = 'object' THEN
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

-- 5. Safe RPC for checking whether an assistant can join a target office during signup
CREATE OR REPLACE FUNCTION public.check_office_join_eligibility(p_lawyer_id UUID)
RETURNS JSONB AS $$
DECLARE
    owner_rec RECORD;
    pkg TEXT;
    lim INTEGER;
    used INTEGER;
BEGIN
    SELECT id, full_name, lawyer_id, role, is_approved, is_active, subscription_status, subscription_end_date
    INTO owner_rec
    FROM public.profiles
    WHERE id = p_lawyer_id;

    IF NOT FOUND OR owner_rec.lawyer_id IS NOT NULL THEN
        RETURN jsonb_build_object(
            'allowed', false,
            'reason', 'not_found',
            'message', 'لم يتم العثور على مكتب محامٍ مسجل بهذا الرقم.'
        );
    END IF;

    IF NOT public.is_office_subscription_active(owner_rec.id) THEN
        RETURN jsonb_build_object(
            'allowed', false,
            'reason', 'office_inactive',
            'message', 'اشتراك هذا المكتب غير نشط أو منتهي الصلاحية حالياً ولا يمكن استقبال طلبات انضمام.'
        );
    END IF;

    pkg := public.get_office_effective_package(owner_rec.id);
    IF pkg <> 'law-office-team' THEN
        RETURN jsonb_build_object(
            'allowed', false,
            'reason', 'solo_plan',
            'package_id', pkg,
            'message', 'هذا المكتب مشترك في «اشتراك المحامي الفردي» ولا يتيح ربط حسابات مساعدين.'
        );
    END IF;

    lim := public.get_office_account_limit(owner_rec.id);
    used := public.get_office_active_account_count(owner_rec.id);

    IF used >= lim THEN
        RETURN jsonb_build_object(
            'allowed', false,
            'reason', 'limit_reached',
            'package_id', pkg,
            'account_limit', lim,
            'used_accounts', used,
            'message', format('وصل هذا المكتب إلى الحد الأقصى للحسابات المسموح بها (%s حساب).', lim)
        );
    END IF;

    RETURN jsonb_build_object(
        'allowed', true,
        'package_id', pkg,
        'account_limit', lim,
        'used_accounts', used,
        'full_name', owner_rec.full_name
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

GRANT EXECUTE ON FUNCTION public.check_office_join_eligibility(UUID) TO anon, authenticated;

-- 6. Strengthen profile protection trigger to guard subscription fields & account limits
CREATE OR REPLACE FUNCTION public.protect_assistant_privilege_fields()
RETURNS TRIGGER AS $$
DECLARE
    target_pkg TEXT;
    target_limit INTEGER;
    active_count INTEGER;
    old_perms JSONB;
    new_perms JSONB;
    was_accepted BOOLEAN := FALSE;
    will_be_accepted BOOLEAN := FALSE;
BEGIN
    -- Platform admins / service_role / migrations bypass client restrictions
    IF current_user IN ('postgres', 'supabase_admin')
       OR current_setting('role', true) = 'service_role'
       OR public.is_admin() THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' THEN
        -- Users can NEVER self-activate or self-assign an approved subscription package or limit
        NEW.role := 'user';
        NEW.is_approved := FALSE;
        NEW.subscription_package_id := NULL;
        NEW.subscription_account_limit := NULL;
        NEW.subscription_approved_at := NULL;
        NEW.subscription_rejection_reason := NULL;
        NEW.subscription_status := 'pending';
        NEW.subscription_requested_at := COALESCE(NEW.subscription_requested_at, NOW());

        IF NEW.lawyer_id IS NOT NULL THEN
            -- Enforce that the target office is active, on 'law-office-team', and has available seat
            IF NOT public.is_office_subscription_active(NEW.lawyer_id) THEN
                RAISE EXCEPTION 'اشتراك المكتب الرئيسي غير نشط أو منتهي الصلاحية حالياً.';
            END IF;
            target_pkg := public.get_office_effective_package(NEW.lawyer_id);
            IF target_pkg <> 'law-office-team' THEN
                RAISE EXCEPTION 'لا يمكن الانضمام إلى مكتب مشترك في باقة المحامي الفردي.';
            END IF;
            NEW.requested_subscription_package_id := NULL;
            NEW.permissions := '{"office_approved": false}'::jsonb;
        ELSE
            -- Validate requested package on lawyer signup
            IF NEW.requested_subscription_package_id NOT IN ('solo-lawyer', 'law-office-team') THEN
                NEW.requested_subscription_package_id := 'solo-lawyer';
            END IF;
        END IF;

        RETURN NEW;
    END IF;

    -- UPDATE protections: prevent non-admins from tampering with subscription fields
    IF NEW.subscription_package_id IS DISTINCT FROM OLD.subscription_package_id
       OR NEW.subscription_status IS DISTINCT FROM OLD.subscription_status
       OR NEW.subscription_account_limit IS DISTINCT FROM OLD.subscription_account_limit
       OR NEW.subscription_approved_at IS DISTINCT FROM OLD.subscription_approved_at
       OR NEW.subscription_rejection_reason IS DISTINCT FROM OLD.subscription_rejection_reason
       OR NEW.subscription_start_date IS DISTINCT FROM OLD.subscription_start_date
       OR NEW.subscription_end_date IS DISTINCT FROM OLD.subscription_end_date THEN
        RAISE EXCEPTION 'تعديل نوع الاشتراك أو حالته أو مدته أو حد الحسابات يتم حصراً من إدارة المنصة.';
    END IF;

    IF NEW.role IS DISTINCT FROM OLD.role AND NEW.role = 'admin' THEN
        RAISE EXCEPTION 'غير مصرح بترقية الحساب إلى مدير عام.';
    END IF;

    -- Prevent non-admin lawyer from changing own is_approved or linking self as assistant
    IF OLD.lawyer_id IS NULL AND auth.uid() = OLD.id THEN
        IF NEW.is_approved IS DISTINCT FROM OLD.is_approved
           OR NEW.lawyer_id IS DISTINCT FROM OLD.lawyer_id THEN
            RAISE EXCEPTION 'غير مصرح بتعديل حالة التفعيل أو الارتباط من جهة المستخدم.';
        END IF;
    END IF;

    -- Assistant self-update protections
    IF OLD.lawyer_id IS NOT NULL AND auth.uid() <> OLD.lawyer_id THEN
        IF NEW.is_approved IS DISTINCT FROM OLD.is_approved
           OR NEW.is_active IS DISTINCT FROM OLD.is_active
           OR NEW.role IS DISTINCT FROM OLD.role
           OR NEW.lawyer_id IS DISTINCT FROM OLD.lawyer_id
           OR NEW.permissions IS DISTINCT FROM OLD.permissions THEN
            RAISE EXCEPTION 'غير مصرح للمساعد بتعديل حالة الموافقة أو الصلاحيات.';
        END IF;
    END IF;

    -- Main lawyer managing an assistant
    IF OLD.lawyer_id IS NOT NULL AND auth.uid() = OLD.lawyer_id THEN
        IF NEW.is_approved IS DISTINCT FROM OLD.is_approved THEN
            RAISE EXCEPTION 'تفعيل حساب المساعد على المنصة يتم حصراً من إدارة المنصة.';
        END IF;
        IF NOT COALESCE(OLD.is_approved, FALSE)
           AND (
               NEW.permissions IS DISTINCT FROM OLD.permissions
               OR COALESCE(NEW.is_active, TRUE) IS DISTINCT FROM COALESCE(OLD.is_active, TRUE)
           ) THEN
            RAISE EXCEPTION 'يجب تفعيل حساب المساعد من إدارة المنصة أولاً قبل قبوله في المكتب أو منحه الصلاحيات.';
        END IF;

        -- Enforce group-plan & account-limit when accepting or reactivating an assistant
        IF NEW.lawyer_id IS NOT NULL AND COALESCE(NEW.is_active, TRUE) = TRUE THEN
            old_perms := COALESCE(OLD.permissions, '{}'::jsonb);
            IF old_perms ? 'permissions' AND jsonb_typeof(old_perms->'permissions') = 'object' THEN
                old_perms := old_perms->'permissions';
            END IF;
            new_perms := COALESCE(NEW.permissions, '{}'::jsonb);
            IF new_perms ? 'permissions' AND jsonb_typeof(new_perms->'permissions') = 'object' THEN
                new_perms := new_perms->'permissions';
            END IF;

            was_accepted := COALESCE(OLD.is_approved, FALSE) = TRUE
                AND COALESCE(OLD.is_active, TRUE) = TRUE
                AND COALESCE((old_perms ->> 'office_approved')::boolean, TRUE) = TRUE
                AND EXISTS (
                    SELECT 1 FROM jsonb_each_text(old_perms) AS kv(k, v)
                    WHERE kv.k LIKE 'can\_%' ESCAPE '\' AND lower(COALESCE(kv.v, 'false')) = 'true'
                );

            will_be_accepted := COALESCE(NEW.is_approved, FALSE) = TRUE
                AND COALESCE(NEW.is_active, TRUE) = TRUE
                AND COALESCE((new_perms ->> 'office_approved')::boolean, TRUE) = TRUE
                AND EXISTS (
                    SELECT 1 FROM jsonb_each_text(new_perms) AS kv(k, v)
                    WHERE kv.k LIKE 'can\_%' ESCAPE '\' AND lower(COALESCE(kv.v, 'false')) = 'true'
                );

            IF will_be_accepted AND NOT was_accepted THEN
                IF NOT public.is_office_subscription_active(OLD.lawyer_id) THEN
                    RAISE EXCEPTION 'لا يمكن قبول أو تفعيل مساعد لأن اشتراك المكتب غير نشط حالياً.';
                END IF;
                target_pkg := public.get_office_effective_package(OLD.lawyer_id);
                IF target_pkg <> 'law-office-team' THEN
                    RAISE EXCEPTION 'اشتراك مكتبك الحالي فردي ولا يسمح بتفعيل مساعدين. يرجى ترقية الباقة إلى اشتراك المكتب الجماعي.';
                END IF;
                target_limit := public.get_office_account_limit(OLD.lawyer_id);
                active_count := public.get_office_active_account_count(OLD.lawyer_id);
                IF active_count >= target_limit THEN
                    RAISE EXCEPTION 'تم الوصول إلى الحد الأقصى للحسابات المسموح بها (% حساب) في باقة مكتبك.', target_limit;
                END IF;
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS protect_profile_privileges_trigger ON public.profiles;
CREATE TRIGGER protect_profile_privileges_trigger
    BEFORE INSERT OR UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.protect_assistant_privilege_fields();

-- 7. Update handle_new_user() to capture requested_subscription_package_id cleanly (NEVER auto-approves!)
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
    meta_lawyer_id UUID;
    raw_mobile TEXT;
    raw_lawyer_mobile TEXT;
    raw_requested_pkg TEXT;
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

    raw_requested_pkg := lower(btrim(COALESCE(NEW.raw_user_meta_data->>'requested_subscription_package_id', '')));
    IF raw_requested_pkg NOT IN ('solo-lawyer', 'law-office-team') THEN
        raw_requested_pkg := 'solo-lawyer';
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
        subscription_end_date,
        requested_subscription_package_id,
        subscription_package_id,
        subscription_status,
        subscription_account_limit,
        subscription_requested_at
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
        COALESCE(lawyer_sub_end, NOW() + INTERVAL '60 days'),
        CASE WHEN meta_lawyer_id IS NULL AND NOT is_admin_email THEN raw_requested_pkg ELSE NULL END,
        CASE WHEN is_admin_email THEN 'law-office-team' ELSE NULL END,
        CASE WHEN is_admin_email THEN 'active' ELSE 'pending' END,
        CASE WHEN is_admin_email THEN 999 ELSE NULL END,
        NOW()
    )
    ON CONFLICT (id) DO NOTHING;

    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth;

-- 8. Backward-compatible register_pending_profile accepting optional p_requested_package_id
CREATE OR REPLACE FUNCTION public.register_pending_profile(
    target_user_id UUID,
    expected_email TEXT,
    p_full_name TEXT,
    p_mobile_number TEXT,
    p_lawyer_id UUID DEFAULT NULL,
    p_requested_package_id TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    auth_rec RECORD;
    resolved_lawyer_id UUID;
    lawyer_sub_end TIMESTAMPTZ;
    is_admin_email BOOLEAN;
    clean_name TEXT;
    clean_mobile TEXT;
    clean_pkg TEXT;
    join_check JSONB;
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
        join_check := public.check_office_join_eligibility(resolved_lawyer_id);
        IF COALESCE((join_check ->> 'allowed')::boolean, FALSE) = FALSE THEN
            RAISE EXCEPTION '%', COALESCE(join_check ->> 'message', 'لا يمكن الانضمام إلى هذا المكتب حالياً.');
        END IF;
        SELECT p.subscription_end_date INTO lawyer_sub_end
        FROM public.profiles p
        WHERE p.id = resolved_lawyer_id AND p.lawyer_id IS NULL
        LIMIT 1;
    END IF;

    clean_pkg := lower(btrim(COALESCE(NULLIF(p_requested_package_id, ''), auth_rec.raw_user_meta_data->>'requested_subscription_package_id', 'solo-lawyer')));
    IF clean_pkg NOT IN ('solo-lawyer', 'law-office-team') THEN
        clean_pkg := 'solo-lawyer';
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
        subscription_end_date,
        requested_subscription_package_id,
        subscription_package_id,
        subscription_status,
        subscription_account_limit,
        subscription_requested_at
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
        COALESCE(lawyer_sub_end, NOW() + INTERVAL '60 days'),
        CASE WHEN resolved_lawyer_id IS NULL AND NOT is_admin_email THEN clean_pkg ELSE NULL END,
        CASE WHEN is_admin_email THEN 'law-office-team' ELSE NULL END,
        CASE WHEN is_admin_email THEN 'active' ELSE 'pending' END,
        CASE WHEN is_admin_email THEN 999 ELSE NULL END,
        NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
        full_name = COALESCE(NULLIF(btrim(EXCLUDED.full_name), ''), public.profiles.full_name),
        mobile_number = COALESCE(NULLIF(btrim(EXCLUDED.mobile_number), ''), public.profiles.mobile_number),
        lawyer_id = CASE
            WHEN COALESCE(public.profiles.is_approved, FALSE) = FALSE AND public.profiles.lawyer_id IS NULL
            THEN EXCLUDED.lawyer_id
            ELSE public.profiles.lawyer_id
        END,
        requested_subscription_package_id = CASE
            WHEN COALESCE(public.profiles.is_approved, FALSE) = FALSE
                 AND public.profiles.subscription_package_id IS NULL
                 AND EXCLUDED.lawyer_id IS NULL
            THEN EXCLUDED.requested_subscription_package_id
            ELSE public.profiles.requested_subscription_package_id
        END,
        subscription_requested_at = COALESCE(public.profiles.subscription_requested_at, NOW()),
        permissions = CASE
            WHEN COALESCE(public.profiles.is_approved, FALSE) = FALSE AND public.profiles.permissions IS NULL AND EXCLUDED.lawyer_id IS NOT NULL
            THEN '{"office_approved": false}'::jsonb
            ELSE public.profiles.permissions
        END,
        updated_at = NOW();

    RETURN jsonb_build_object(
        'success', true,
        'id', target_user_id,
        'lawyer_id', resolved_lawyer_id,
        'requested_subscription_package_id', CASE WHEN resolved_lawyer_id IS NULL THEN clean_pkg ELSE NULL END
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth;

GRANT EXECUTE ON FUNCTION public.register_pending_profile(UUID, TEXT, TEXT, TEXT, UUID, TEXT) TO anon, authenticated;

-- 9. Admin-only atomic subscription review & management RPC
CREATE OR REPLACE FUNCTION public.admin_manage_subscription(
    p_user_id UUID,
    p_action TEXT, -- 'approve' | 'reject' | 'update' | 'suspend' | 'reactivate'
    p_package_id TEXT DEFAULT NULL,
    p_account_limit INTEGER DEFAULT NULL,
    p_start_date TIMESTAMPTZ DEFAULT NULL,
    p_end_date TIMESTAMPTZ DEFAULT NULL,
    p_rejection_reason TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    target RECORD;
    final_pkg TEXT;
    final_limit INTEGER;
    final_status TEXT;
    final_approved BOOLEAN;
    final_active BOOLEAN;
    final_approved_at TIMESTAMPTZ;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'إدارة الاشتراكات متاحة لمدير المنصة فقط.';
    END IF;

    SELECT * INTO target FROM public.profiles WHERE id = p_user_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'المستخدم غير موجود.';
    END IF;

    final_pkg := lower(btrim(COALESCE(NULLIF(p_package_id, ''), target.subscription_package_id, target.requested_subscription_package_id, 'solo-lawyer')));
    IF final_pkg NOT IN ('solo-lawyer', 'law-office-team') THEN
        final_pkg := 'solo-lawyer';
    END IF;

    IF final_pkg = 'law-office-team' THEN
        final_limit := GREATEST(2, COALESCE(p_account_limit, target.subscription_account_limit, 5));
    ELSE
        final_limit := 1;
    END IF;

    final_approved := COALESCE(target.is_approved, FALSE);
    final_active := COALESCE(target.is_active, TRUE);
    final_status := COALESCE(target.subscription_status, 'pending');
    final_approved_at := target.subscription_approved_at;

    IF p_action = 'approve' THEN
        final_approved := TRUE;
        final_active := TRUE;
        final_status := 'active';
        final_approved_at := NOW();
    ELSIF p_action = 'reject' THEN
        final_approved := FALSE;
        final_active := FALSE;
        final_status := 'rejected';
    ELSIF p_action = 'suspend' THEN
        final_active := FALSE;
        final_status := 'suspended';
    ELSIF p_action = 'reactivate' THEN
        final_approved := TRUE;
        final_active := TRUE;
        final_status := CASE
            WHEN COALESCE(p_end_date, target.subscription_end_date) IS NOT NULL
                 AND COALESCE(p_end_date, target.subscription_end_date)::date < CURRENT_DATE
                THEN 'expired'
            ELSE 'active'
        END;
        final_approved_at := COALESCE(final_approved_at, NOW());
    ELSIF p_action = 'update' THEN
        IF COALESCE(p_end_date, target.subscription_end_date) IS NOT NULL
           AND COALESCE(p_end_date, target.subscription_end_date)::date < CURRENT_DATE THEN
            final_status := 'expired';
        ELSIF final_approved AND final_active THEN
            final_status := 'active';
        END IF;
    ELSE
        RAISE EXCEPTION 'إجراء غير مدعوم: %', p_action;
    END IF;

    -- IMPORTANT: Converting 'law-office-team' -> 'solo-lawyer' NEVER deletes assistant accounts or data.
    -- Their lawyer_id and office records stay preserved so upgrading back restores access immediately.
    UPDATE public.profiles
    SET
        subscription_package_id = CASE WHEN target.lawyer_id IS NULL THEN final_pkg ELSE subscription_package_id END,
        subscription_account_limit = CASE WHEN target.lawyer_id IS NULL THEN final_limit ELSE subscription_account_limit END,
        subscription_status = final_status,
        subscription_start_date = COALESCE(p_start_date, subscription_start_date),
        subscription_end_date = COALESCE(p_end_date, subscription_end_date),
        subscription_approved_at = final_approved_at,
        subscription_rejection_reason = CASE
            WHEN p_action IN ('approve', 'reactivate') THEN NULL
            ELSE COALESCE(p_rejection_reason, subscription_rejection_reason)
        END,
        is_approved = final_approved,
        is_active = final_active,
        updated_at = NOW()
    WHERE id = p_user_id;

    -- Keep assistant subscription_end_date synchronized visually when main lawyer duration changes
    IF target.lawyer_id IS NULL AND COALESCE(p_end_date, target.subscription_end_date) IS NOT NULL THEN
        UPDATE public.profiles
        SET
            subscription_end_date = COALESCE(p_end_date, target.subscription_end_date),
            updated_at = NOW()
        WHERE lawyer_id = p_user_id;
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'id', p_user_id,
        'subscription_package_id', final_pkg,
        'subscription_account_limit', final_limit,
        'subscription_status', final_status
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

GRANT EXECUTE ON FUNCTION public.admin_manage_subscription(UUID, TEXT, TEXT, INTEGER, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) TO authenticated;
