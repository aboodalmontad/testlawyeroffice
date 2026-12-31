-- ============================================================================
-- Lawyer Business Management System
-- Instant 2-Month Free Trial + During-Trial Phone Verification Migration
-- ============================================================================
-- SAFE, ADDITIVE & IDEMPOTENT:
--   * Does NOT drop or rename existing tables, columns, or user records.
--   * Preserves ALL existing accounts, paid durations, group offices,
--     assistants, links, and permissions.
--   * Does NOT mark legacy approved accounts as unverified.
--   * Enables instant 60-day free trial WITHOUT prior OTP for NEW lawyers
--     (both 'solo-lawyer' and 'law-office-team') with full chosen-package
--     features during the trial.
--   * Enforces mobile_verified = TRUE before transitioning to PAID subscription.
--   * Adds OTP attempt lockout, rate limiting, and anti-reuse protection.
--   * Adds persistent subscription_notifications log with milestone uniqueness.
--   * Rollback notes are included at the bottom of this file.
-- ============================================================================

-- 1. Additive columns on public.profiles
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS subscription_phase TEXT,
    ADD COLUMN IF NOT EXISTS trial_started_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS trial_ends_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS phone_verified_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS paid_subscription_requested_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS paid_subscription_request_status TEXT,
    ADD COLUMN IF NOT EXISTS renewal_requested_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS otp_attempts INTEGER DEFAULT 0,
    ADD COLUMN IF NOT EXISTS otp_locked_until TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS otp_last_sent_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS otp_used_at TIMESTAMPTZ;

-- 2. Safely update CHECK constraints
DO $$
BEGIN
    -- Expand subscription_status to support 'trial' and 'paid' alongside legacy values
    IF EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'profiles_subscription_status_check'
    ) THEN
        ALTER TABLE public.profiles DROP CONSTRAINT profiles_subscription_status_check;
    END IF;

    ALTER TABLE public.profiles
        ADD CONSTRAINT profiles_subscription_status_check
        CHECK (
            subscription_status IS NULL
            OR subscription_status IN ('trial', 'paid', 'pending', 'active', 'expired', 'suspended', 'rejected')
        );

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'profiles_subscription_phase_check'
    ) THEN
        ALTER TABLE public.profiles
            ADD CONSTRAINT profiles_subscription_phase_check
            CHECK (
                subscription_phase IS NULL
                OR subscription_phase IN ('trial', 'paid')
            );
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'profiles_paid_request_status_check'
    ) THEN
        ALTER TABLE public.profiles
            ADD CONSTRAINT profiles_paid_request_status_check
            CHECK (
                paid_subscription_request_status IS NULL
                OR paid_subscription_request_status IN ('none', 'requested', 'approved', 'rejected')
            );
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_profiles_subscription_phase
    ON public.profiles (subscription_phase);
CREATE INDEX IF NOT EXISTS idx_profiles_mobile_verified
    ON public.profiles (mobile_verified);
CREATE INDEX IF NOT EXISTS idx_profiles_trial_ends_at
    ON public.profiles (trial_ends_at);

-- 3. Persistent subscription/trial notifications log (deduplicated per milestone)
CREATE TABLE IF NOT EXISTS public.subscription_notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    milestone_key TEXT NOT NULL CHECK (
        milestone_key IN ('trial_14d', 'trial_7d', 'trial_3d', 'trial_1d', 'trial_expired')
    ),
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    channel TEXT NOT NULL DEFAULT 'in_app',
    status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'read')),
    sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    read_at TIMESTAMPTZ,
    UNIQUE (user_id, milestone_key)
);

CREATE INDEX IF NOT EXISTS idx_sub_notifs_user_id
    ON public.subscription_notifications (user_id, sent_at DESC);

ALTER TABLE public.subscription_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sub_notifs_select_own_or_admin ON public.subscription_notifications;
CREATE POLICY sub_notifs_select_own_or_admin
    ON public.subscription_notifications
    FOR SELECT
    TO authenticated
    USING (user_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS sub_notifs_insert_own_or_admin ON public.subscription_notifications;
CREATE POLICY sub_notifs_insert_own_or_admin
    ON public.subscription_notifications
    FOR INSERT
    TO authenticated
    WITH CHECK (user_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS sub_notifs_update_own_or_admin ON public.subscription_notifications;
CREATE POLICY sub_notifs_update_own_or_admin
    ON public.subscription_notifications
    FOR UPDATE
    TO authenticated
    USING (user_id = auth.uid() OR public.is_admin())
    WITH CHECK (user_id = auth.uid() OR public.is_admin());

-- 4. Safe backward-compatible backfill for EXISTING accounts ONLY
--    * NEVER resets paid subscription dates.
--    * NEVER marks legacy approved accounts as unverified.
UPDATE public.profiles
SET
    subscription_phase = COALESCE(subscription_phase, 'paid'),
    paid_subscription_request_status = COALESCE(paid_subscription_request_status, 'none'),
    otp_attempts = COALESCE(otp_attempts, 0),
    phone_verified_at = CASE
        WHEN phone_verified_at IS NULL AND COALESCE(mobile_verified, FALSE) = TRUE
            THEN COALESCE(subscription_approved_at, created_at, NOW())
        ELSE phone_verified_at
    END
WHERE lawyer_id IS NULL
  AND COALESCE(role, 'user') <> 'admin'
  AND subscription_phase IS NULL
  AND COALESCE(is_approved, FALSE) = TRUE;

UPDATE public.profiles
SET
    paid_subscription_request_status = COALESCE(paid_subscription_request_status, 'none'),
    otp_attempts = COALESCE(otp_attempts, 0)
WHERE paid_subscription_request_status IS NULL OR otp_attempts IS NULL;

-- 5. Helper: Normalize mobile to last 9 digits for duplicate trial abuse checks
CREATE OR REPLACE FUNCTION public.normalize_mobile_last9(p_mobile TEXT)
RETURNS TEXT AS $$
DECLARE
    digits TEXT;
BEGIN
    digits := regexp_replace(COALESCE(p_mobile, ''), '[^0-9]', '', 'g');
    IF length(digits) >= 9 THEN
        RETURN right(digits, 9);
    END IF;
    RETURN digits;
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- 6. Update is_office_subscription_active() so active TRIAL offices (even with unverified owner phone) work 100%
CREATE OR REPLACE FUNCTION public.is_office_subscription_active(target_office_id UUID)
RETURNS BOOLEAN AS $$
DECLARE
    owner_rec RECORD;
    effective_end TIMESTAMPTZ;
BEGIN
    SELECT role, is_approved, is_active, subscription_phase, subscription_status, trial_ends_at, subscription_end_date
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

    IF COALESCE(owner_rec.subscription_phase, '') = 'trial' OR owner_rec.subscription_status = 'trial' THEN
        effective_end := COALESCE(owner_rec.trial_ends_at, owner_rec.subscription_end_date);
    ELSE
        effective_end := COALESCE(owner_rec.subscription_end_date, owner_rec.trial_ends_at);
    END IF;

    IF effective_end IS NOT NULL AND effective_end::date < CURRENT_DATE THEN
        RETURN FALSE;
    END IF;

    RETURN TRUE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 7. Strengthen profile protection trigger to block client-side subscription/trial/OTP tampering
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
    -- Platform admins / service_role / migrations / trusted SECURITY DEFINER RPCs
    IF current_user IN ('postgres', 'supabase_admin')
       OR current_setting('role', true) = 'service_role'
       OR public.is_admin() THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' THEN
        -- Users inserting directly via REST API cannot self-grant paid subscriptions or admin role.
        -- Instant trial creation is executed strictly through handle_new_user() / register_pending_profile().
        NEW.role := 'user';
        NEW.is_approved := FALSE;
        NEW.subscription_package_id := NULL;
        NEW.subscription_account_limit := NULL;
        NEW.subscription_approved_at := NULL;
        NEW.subscription_rejection_reason := NULL;
        NEW.subscription_phase := NULL;
        NEW.subscription_status := 'pending';
        NEW.mobile_verified := FALSE;
        NEW.phone_verified_at := NULL;
        NEW.otp_code := NULL;
        NEW.otp_expires_at := NULL;
        NEW.otp_attempts := 0;
        NEW.otp_locked_until := NULL;
        NEW.otp_used_at := NULL;
        NEW.subscription_requested_at := COALESCE(NEW.subscription_requested_at, NOW());

        IF NEW.lawyer_id IS NOT NULL THEN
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
            IF NEW.requested_subscription_package_id NOT IN ('solo-lawyer', 'law-office-team') THEN
                NEW.requested_subscription_package_id := 'solo-lawyer';
            END IF;
        END IF;

        RETURN NEW;
    END IF;

    -- UPDATE protections: prevent non-admins from tampering with subscription, trial, verification, or OTP fields
    IF NEW.subscription_package_id IS DISTINCT FROM OLD.subscription_package_id
       OR NEW.subscription_phase IS DISTINCT FROM OLD.subscription_phase
       OR NEW.subscription_status IS DISTINCT FROM OLD.subscription_status
       OR NEW.subscription_account_limit IS DISTINCT FROM OLD.subscription_account_limit
       OR NEW.subscription_approved_at IS DISTINCT FROM OLD.subscription_approved_at
       OR NEW.subscription_rejection_reason IS DISTINCT FROM OLD.subscription_rejection_reason
       OR NEW.subscription_start_date IS DISTINCT FROM OLD.subscription_start_date
       OR NEW.subscription_end_date IS DISTINCT FROM OLD.subscription_end_date
       OR NEW.trial_started_at IS DISTINCT FROM OLD.trial_started_at
       OR NEW.trial_ends_at IS DISTINCT FROM OLD.trial_ends_at
       OR NEW.trial_used IS DISTINCT FROM OLD.trial_used
       OR NEW.mobile_verified IS DISTINCT FROM OLD.mobile_verified
       OR NEW.phone_verified_at IS DISTINCT FROM OLD.phone_verified_at
       OR NEW.otp_code IS DISTINCT FROM OLD.otp_code
       OR NEW.otp_expires_at IS DISTINCT FROM OLD.otp_expires_at
       OR NEW.otp_attempts IS DISTINCT FROM OLD.otp_attempts
       OR NEW.otp_locked_until IS DISTINCT FROM OLD.otp_locked_until
       OR NEW.otp_used_at IS DISTINCT FROM OLD.otp_used_at THEN
        RAISE EXCEPTION 'تعديل حالة الاشتراك أو الفترة التجريبية أو توثيق الهاتف يتم حصراً عبر النظام الآمن وإدارة المنصة.';
    END IF;

    IF NEW.role IS DISTINCT FROM OLD.role AND NEW.role = 'admin' THEN
        RAISE EXCEPTION 'غير مصرح بترقية الحساب إلى مدير عام.';
    END IF;

    IF OLD.lawyer_id IS NULL AND auth.uid() = OLD.id THEN
        IF NEW.is_approved IS DISTINCT FROM OLD.is_approved
           OR NEW.lawyer_id IS DISTINCT FROM OLD.lawyer_id THEN
            RAISE EXCEPTION 'غير مصرح بتعديل حالة التفعيل أو الارتباط من جهة المستخدم.';
        END IF;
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

    -- Main lawyer managing an assistant (allowed during BOTH Group Trial AND Group Paid, even if owner phone is unverified during trial)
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
                    RAISE EXCEPTION 'اشتراك مكتبك الحالي فردي ولا يسمح بتفعيل مساعدين. يرجى الترقية إلى الاشتراك الجماعي.';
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

-- 8. Updated handle_new_user(): Instant 2-month (60-day) FREE TRIAL for new lawyers WITHOUT prior OTP
--    * Assistants still follow existing 2-stage flow (is_approved = FALSE, pending platform activation).
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
    meta_lawyer_id UUID;
    raw_mobile TEXT;
    mobile_last9 TEXT;
    raw_lawyer_mobile TEXT;
    raw_requested_pkg TEXT;
    lawyer_sub_end TIMESTAMPTZ;
    is_admin_email BOOLEAN;
    duplicate_exists BOOLEAN := FALSE;
    join_blocked BOOLEAN := FALSE;
    target_pkg TEXT;
    target_limit INTEGER;
    active_count INTEGER;
    trial_limit INTEGER := 1;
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
          AND public.normalize_mobile_last9(p.mobile_number) = right(raw_lawyer_mobile, 9)
        LIMIT 1;
    END IF;

    IF meta_lawyer_id IS NOT NULL THEN
        SELECT COALESCE(p.trial_ends_at, p.subscription_end_date) INTO lawyer_sub_end
        FROM public.profiles p
        WHERE p.id = meta_lawyer_id AND p.lawyer_id IS NULL
        LIMIT 1;
        IF NOT FOUND THEN
            meta_lawyer_id := NULL;
        ELSE
            -- Strictly block linking an assistant to a Solo Lawyer, inactive office, or full office
            target_pkg := public.get_office_effective_package(meta_lawyer_id);
            target_limit := public.get_office_account_limit(meta_lawyer_id);
            active_count := public.get_office_active_account_count(meta_lawyer_id);
            IF target_pkg <> 'law-office-team'
               OR NOT public.is_office_subscription_active(meta_lawyer_id)
               OR active_count >= target_limit THEN
                meta_lawyer_id := NULL;
                join_blocked := TRUE;
            END IF;
        END IF;
    END IF;

    raw_requested_pkg := lower(btrim(COALESCE(NEW.raw_user_meta_data->>'requested_subscription_package_id', '')));
    IF raw_requested_pkg NOT IN ('solo-lawyer', 'law-office-team') THEN
        raw_requested_pkg := 'solo-lawyer';
    END IF;

    IF raw_requested_pkg = 'law-office-team' THEN
        trial_limit := 5;
    ELSE
        trial_limit := 1;
    END IF;

    raw_mobile := regexp_replace(COALESCE(NEW.raw_user_meta_data->>'mobile_number', ''), '[^0-9]', '', 'g');
    IF length(raw_mobile) >= 9 AND left(right(raw_mobile, 9), 1) = '9' THEN
        raw_mobile := '0' || right(raw_mobile, 9);
    ELSE
        raw_mobile := COALESCE(NULLIF(btrim(NEW.raw_user_meta_data->>'mobile_number'), ''), '');
    END IF;

    mobile_last9 := public.normalize_mobile_last9(raw_mobile);

    -- Prevent trial abuse if the same mobile number already has a lawyer profile
    IF meta_lawyer_id IS NULL AND NOT is_admin_email AND length(mobile_last9) >= 9 THEN
        SELECT EXISTS (
            SELECT 1 FROM public.profiles p
            WHERE p.id <> NEW.id
              AND public.normalize_mobile_last9(p.mobile_number) = mobile_last9
        ) INTO duplicate_exists;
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
        phone_verified_at,
        trial_used,
        trial_started_at,
        trial_ends_at,
        permissions,
        subscription_start_date,
        subscription_end_date,
        requested_subscription_package_id,
        subscription_package_id,
        subscription_phase,
        subscription_status,
        subscription_account_limit,
        subscription_requested_at,
        paid_subscription_request_status
    )
    VALUES (
        NEW.id,
        COALESCE(NULLIF(btrim(NEW.raw_user_meta_data->>'full_name'), ''), 'مستخدم جديد'),
        raw_mobile,
        CASE WHEN is_admin_email THEN 'admin' ELSE 'user' END,
        meta_lawyer_id,
        -- Admin, new non-duplicate lawyers, AND eligible group-office assistants get instant platform activation!
        -- Office access for assistants stays locked (permissions.office_approved = false) until the group manager approves & assigns permissions.
        CASE
            WHEN is_admin_email THEN TRUE
            WHEN join_blocked THEN FALSE
            WHEN duplicate_exists THEN FALSE
            ELSE TRUE
        END,
        TRUE,
        -- New lawyers and assistants ALWAYS start with mobile_verified = FALSE (verified via WhatsApp OTP flow)
        CASE
            WHEN is_admin_email THEN TRUE
            ELSE FALSE
        END,
        CASE WHEN is_admin_email THEN NOW() ELSE NULL END,
        CASE WHEN meta_lawyer_id IS NULL AND NOT join_blocked AND NOT is_admin_email AND NOT duplicate_exists THEN TRUE ELSE FALSE END,
        CASE WHEN meta_lawyer_id IS NULL AND NOT join_blocked AND NOT is_admin_email AND NOT duplicate_exists THEN NOW() ELSE NULL END,
        CASE WHEN meta_lawyer_id IS NULL AND NOT join_blocked AND NOT is_admin_email AND NOT duplicate_exists THEN NOW() + INTERVAL '60 days' ELSE NULL END,
        CASE WHEN meta_lawyer_id IS NOT NULL THEN '{"office_approved": false}'::jsonb ELSE NULL END,
        NOW(),
        CASE
            WHEN is_admin_email THEN NOW() + INTERVAL '3650 days'
            WHEN meta_lawyer_id IS NOT NULL THEN COALESCE(lawyer_sub_end, NOW() + INTERVAL '60 days')
            WHEN duplicate_exists OR join_blocked THEN NOW()
            ELSE NOW() + INTERVAL '60 days'
        END,
        CASE WHEN meta_lawyer_id IS NULL AND NOT join_blocked AND NOT is_admin_email THEN raw_requested_pkg ELSE NULL END,
        CASE
            WHEN is_admin_email THEN 'law-office-team'
            WHEN meta_lawyer_id IS NULL AND NOT join_blocked AND NOT duplicate_exists THEN raw_requested_pkg
            ELSE NULL
        END,
        CASE
            WHEN is_admin_email THEN 'paid'
            WHEN meta_lawyer_id IS NULL AND NOT join_blocked AND NOT duplicate_exists THEN 'trial'
            ELSE NULL
        END,
        CASE
            WHEN is_admin_email THEN 'paid'
            WHEN meta_lawyer_id IS NOT NULL THEN 'active'
            WHEN join_blocked OR duplicate_exists THEN 'pending'
            ELSE 'trial'
        END,
        CASE
            WHEN is_admin_email THEN 999
            WHEN meta_lawyer_id IS NULL AND NOT join_blocked AND NOT duplicate_exists THEN trial_limit
            ELSE NULL
        END,
        NOW(),
        'none'
    )
    ON CONFLICT (id) DO NOTHING;

    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth;

-- 9. Updated register_pending_profile(): Grants instant 60-day trial ONCE for new lawyers (solo or group)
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
    existing_rec RECORD;
    resolved_lawyer_id UUID;
    lawyer_sub_end TIMESTAMPTZ;
    is_admin_email BOOLEAN;
    clean_name TEXT;
    clean_mobile TEXT;
    mobile_last9 TEXT;
    clean_pkg TEXT;
    trial_limit INTEGER := 1;
    join_check JSONB;
    duplicate_exists BOOLEAN := FALSE;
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
    mobile_last9 := public.normalize_mobile_last9(clean_mobile);

    resolved_lawyer_id := p_lawyer_id;
    IF resolved_lawyer_id IS NULL AND COALESCE(auth_rec.raw_user_meta_data->>'lawyer_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        resolved_lawyer_id := (auth_rec.raw_user_meta_data->>'lawyer_id')::uuid;
    END IF;
    IF resolved_lawyer_id IS NULL AND length(public.normalize_mobile_last9(auth_rec.raw_user_meta_data->>'lawyer_mobile_number')) >= 9 THEN
        SELECT p.id INTO resolved_lawyer_id
        FROM public.profiles p
        WHERE p.lawyer_id IS NULL
          AND public.normalize_mobile_last9(p.mobile_number) = public.normalize_mobile_last9(auth_rec.raw_user_meta_data->>'lawyer_mobile_number')
        LIMIT 1;
    END IF;

    IF resolved_lawyer_id IS NOT NULL THEN
        join_check := public.check_office_join_eligibility(resolved_lawyer_id);
        IF COALESCE((join_check ->> 'allowed')::boolean, FALSE) = FALSE THEN
            RAISE EXCEPTION '%', COALESCE(join_check ->> 'message', 'لا يمكن الانضمام إلى هذا المكتب حالياً.');
        END IF;
        SELECT COALESCE(p.trial_ends_at, p.subscription_end_date) INTO lawyer_sub_end
        FROM public.profiles p
        WHERE p.id = resolved_lawyer_id AND p.lawyer_id IS NULL
        LIMIT 1;
    END IF;

    clean_pkg := lower(btrim(COALESCE(NULLIF(p_requested_package_id, ''), auth_rec.raw_user_meta_data->>'requested_subscription_package_id', 'solo-lawyer')));
    IF clean_pkg NOT IN ('solo-lawyer', 'law-office-team') THEN
        clean_pkg := 'solo-lawyer';
    END IF;
    trial_limit := CASE WHEN clean_pkg = 'law-office-team' THEN 5 ELSE 1 END;

    -- Check duplicate mobile number to prevent repeat free-trial abuse
    IF resolved_lawyer_id IS NULL AND NOT is_admin_email AND length(mobile_last9) >= 9 THEN
        SELECT EXISTS (
            SELECT 1 FROM public.profiles p
            WHERE p.id <> target_user_id
              AND public.normalize_mobile_last9(p.mobile_number) = mobile_last9
        ) INTO duplicate_exists;

        IF duplicate_exists THEN
            RAISE EXCEPTION 'رقم الجوال هذا مسجل مسبقاً في النظام. لا يمكن إنشاء فترة تجريبية مجانية جديدة لنفس الرقم.';
        END IF;
    END IF;

    SELECT * INTO existing_rec FROM public.profiles WHERE id = target_user_id;

    IF NOT FOUND THEN
        INSERT INTO public.profiles (
            id,
            full_name,
            mobile_number,
            role,
            lawyer_id,
            is_approved,
            is_active,
            mobile_verified,
            phone_verified_at,
            trial_used,
            trial_started_at,
            trial_ends_at,
            permissions,
            subscription_start_date,
            subscription_end_date,
            requested_subscription_package_id,
            subscription_package_id,
            subscription_phase,
            subscription_status,
            subscription_account_limit,
            subscription_requested_at,
            paid_subscription_request_status
        )
        VALUES (
            target_user_id,
            clean_name,
            clean_mobile,
            CASE WHEN is_admin_email THEN 'admin' ELSE 'user' END,
            resolved_lawyer_id,
            CASE WHEN is_admin_email THEN TRUE ELSE TRUE END,
            TRUE,
            CASE WHEN is_admin_email THEN TRUE ELSE FALSE END,
            CASE WHEN is_admin_email THEN NOW() ELSE NULL END,
            CASE WHEN resolved_lawyer_id IS NULL AND NOT is_admin_email THEN TRUE ELSE FALSE END,
            CASE WHEN resolved_lawyer_id IS NULL AND NOT is_admin_email THEN NOW() ELSE NULL END,
            CASE WHEN resolved_lawyer_id IS NULL AND NOT is_admin_email THEN NOW() + INTERVAL '60 days' ELSE NULL END,
            CASE WHEN resolved_lawyer_id IS NOT NULL THEN '{"office_approved": false}'::jsonb ELSE NULL END,
            NOW(),
            CASE
                WHEN is_admin_email THEN NOW() + INTERVAL '3650 days'
                WHEN resolved_lawyer_id IS NOT NULL THEN COALESCE(lawyer_sub_end, NOW() + INTERVAL '60 days')
                ELSE NOW() + INTERVAL '60 days'
            END,
            CASE WHEN resolved_lawyer_id IS NULL AND NOT is_admin_email THEN clean_pkg ELSE NULL END,
            CASE WHEN is_admin_email THEN 'law-office-team' WHEN resolved_lawyer_id IS NULL THEN clean_pkg ELSE NULL END,
            CASE WHEN is_admin_email THEN 'paid' WHEN resolved_lawyer_id IS NULL THEN 'trial' ELSE NULL END,
            CASE WHEN is_admin_email THEN 'paid' WHEN resolved_lawyer_id IS NOT NULL THEN 'active' ELSE 'trial' END,
            CASE WHEN is_admin_email THEN 999 WHEN resolved_lawyer_id IS NULL THEN trial_limit ELSE NULL END,
            NOW(),
            'none'
        );
    ELSE
        -- Initialize instant trial once for new lawyers OR instant platform activation for new eligible group-office assistants
        UPDATE public.profiles
        SET
            full_name = COALESCE(NULLIF(btrim(clean_name), ''), full_name),
            mobile_number = COALESCE(NULLIF(btrim(clean_mobile), ''), mobile_number),
            lawyer_id = CASE
                WHEN COALESCE(is_approved, FALSE) = FALSE AND lawyer_id IS NULL AND resolved_lawyer_id IS NOT NULL
                THEN resolved_lawyer_id
                ELSE lawyer_id
            END,
            requested_subscription_package_id = CASE
                WHEN COALESCE(trial_used, FALSE) = FALSE AND subscription_package_id IS NULL AND resolved_lawyer_id IS NULL AND NOT is_admin_email
                THEN clean_pkg
                ELSE requested_subscription_package_id
            END,
            subscription_package_id = CASE
                WHEN COALESCE(trial_used, FALSE) = FALSE AND subscription_package_id IS NULL AND resolved_lawyer_id IS NULL AND NOT is_admin_email
                THEN clean_pkg
                ELSE subscription_package_id
            END,
            subscription_phase = CASE
                WHEN COALESCE(trial_used, FALSE) = FALSE AND subscription_phase IS NULL AND resolved_lawyer_id IS NULL AND NOT is_admin_email
                THEN 'trial'
                ELSE subscription_phase
            END,
            subscription_status = CASE
                WHEN COALESCE(trial_used, FALSE) = FALSE AND COALESCE(subscription_status, 'pending') = 'pending' AND resolved_lawyer_id IS NULL AND NOT is_admin_email
                THEN 'trial'
                WHEN COALESCE(subscription_status, 'pending') = 'pending' AND resolved_lawyer_id IS NOT NULL
                THEN 'active'
                ELSE subscription_status
            END,
            subscription_account_limit = CASE
                WHEN COALESCE(trial_used, FALSE) = FALSE AND subscription_account_limit IS NULL AND resolved_lawyer_id IS NULL AND NOT is_admin_email
                THEN trial_limit
                ELSE subscription_account_limit
            END,
            is_approved = CASE
                WHEN COALESCE(trial_used, FALSE) = FALSE AND COALESCE(is_approved, FALSE) = FALSE AND resolved_lawyer_id IS NULL AND NOT is_admin_email AND COALESCE(subscription_status, 'pending') = 'pending'
                THEN TRUE
                WHEN COALESCE(is_approved, FALSE) = FALSE AND resolved_lawyer_id IS NOT NULL AND COALESCE(subscription_status, 'pending') = 'pending'
                THEN TRUE
                ELSE is_approved
            END,
            trial_used = CASE
                WHEN COALESCE(trial_used, FALSE) = FALSE AND resolved_lawyer_id IS NULL AND NOT is_admin_email
                THEN TRUE
                ELSE trial_used
            END,
            trial_started_at = CASE
                WHEN trial_started_at IS NULL AND resolved_lawyer_id IS NULL AND NOT is_admin_email AND COALESCE(trial_used, FALSE) = FALSE
                THEN NOW()
                ELSE trial_started_at
            END,
            trial_ends_at = CASE
                WHEN trial_ends_at IS NULL AND resolved_lawyer_id IS NULL AND NOT is_admin_email AND COALESCE(trial_used, FALSE) = FALSE
                THEN NOW() + INTERVAL '60 days'
                ELSE trial_ends_at
            END,
            subscription_end_date = CASE
                WHEN resolved_lawyer_id IS NULL AND NOT is_admin_email AND COALESCE(trial_used, FALSE) = FALSE AND subscription_approved_at IS NULL
                THEN NOW() + INTERVAL '60 days'
                ELSE subscription_end_date
            END,
            permissions = CASE
                WHEN COALESCE(is_approved, FALSE) = FALSE AND permissions IS NULL AND resolved_lawyer_id IS NOT NULL
                THEN '{"office_approved": false}'::jsonb
                ELSE permissions
            END,
            updated_at = NOW()
        WHERE id = target_user_id;
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'id', target_user_id,
        'lawyer_id', resolved_lawyer_id,
        'subscription_package_id', CASE WHEN resolved_lawyer_id IS NULL THEN clean_pkg ELSE NULL END,
        'subscription_phase', CASE WHEN resolved_lawyer_id IS NULL THEN 'trial' ELSE NULL END,
        'trial_days', 60
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth;

GRANT EXECUTE ON FUNCTION public.register_pending_profile(UUID, TEXT, TEXT, TEXT, UUID, TEXT) TO anon, authenticated;

-- 10. Secure OTP request RPC (rate-limited: max 1 code per 60 seconds, 24h expiry, clears previous used state)
CREATE OR REPLACE FUNCTION public.request_mobile_verification_otp()
RETURNS JSONB AS $$
DECLARE
    me RECORD;
    new_code TEXT;
    now_ts TIMESTAMPTZ := NOW();
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'يجب تسجيل الدخول أولاً.';
    END IF;

    SELECT id, mobile_verified, otp_code, otp_expires_at, otp_last_sent_at, otp_locked_until, otp_used_at
    INTO me
    FROM public.profiles
    WHERE id = auth.uid();

    IF NOT FOUND THEN
        RAISE EXCEPTION 'لم يتم العثور على الحساب.';
    END IF;

    IF COALESCE(me.mobile_verified, FALSE) = TRUE THEN
        RETURN jsonb_build_object('success', true, 'already_verified', true, 'message', 'رقم الهاتف موثّق مسبقاً.');
    END IF;

    IF me.otp_locked_until IS NOT NULL AND me.otp_locked_until > now_ts THEN
        RAISE EXCEPTION 'تم إيقاف التحقق مؤقتاً بسبب محاولات خاطئة متكررة. يرجى المحاولة لاحقاً.';
    END IF;

    -- Rate limit: reuse active unused code if requested within 60 seconds
    IF me.otp_last_sent_at IS NOT NULL
       AND me.otp_last_sent_at > (now_ts - INTERVAL '60 seconds')
       AND me.otp_code IS NOT NULL
       AND me.otp_used_at IS NULL
       AND (me.otp_expires_at IS NULL OR me.otp_expires_at > now_ts) THEN
        RETURN jsonb_build_object(
            'success', true,
            'otp_code', me.otp_code,
            'expires_at', me.otp_expires_at,
            'rate_limited', true,
            'message', 'تم إصدار رمز تحقق قبل قليل. يرجى استخدام نفس الرمز لإرساله للإدارة عبر واتساب.'
        );
    END IF;

    new_code := lpad((floor(random() * 900000) + 100000)::text, 6, '0');

    UPDATE public.profiles
    SET
        otp_code = new_code,
        otp_expires_at = now_ts + INTERVAL '24 hours',
        otp_last_sent_at = now_ts,
        otp_used_at = NULL,
        otp_attempts = 0,
        updated_at = now_ts
    WHERE id = auth.uid();

    RETURN jsonb_build_object(
        'success', true,
        'otp_code', new_code,
        'expires_at', now_ts + INTERVAL '24 hours',
        'message', 'تم إنشاء رمز توثيق رقم الهاتف بنجاح.'
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

GRANT EXECUTE ON FUNCTION public.request_mobile_verification_otp() TO authenticated;

-- 11. Secure OTP verification RPC (anti-reuse, expiry, 5-attempt lockout for 15 minutes)
CREATE OR REPLACE FUNCTION public.verify_mobile_otp_secure(p_code TEXT)
RETURNS JSONB AS $$
DECLARE
    me RECORD;
    clean_code TEXT;
    now_ts TIMESTAMPTZ := NOW();
    next_attempts INTEGER;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'يجب تسجيل الدخول أولاً.';
    END IF;

    clean_code := regexp_replace(COALESCE(p_code, ''), '[^0-9]', '', 'g');
    IF length(clean_code) <> 6 THEN
        RAISE EXCEPTION 'يرجى إدخال رمز تحقق مكوّن من 6 أرقام.';
    END IF;

    SELECT id, mobile_verified, otp_code, otp_expires_at, otp_attempts, otp_locked_until, otp_used_at
    INTO me
    FROM public.profiles
    WHERE id = auth.uid()
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'لم يتم العثور على الحساب.';
    END IF;

    IF COALESCE(me.mobile_verified, FALSE) = TRUE THEN
        RETURN jsonb_build_object('success', true, 'already_verified', true, 'message', 'رقم الهاتف موثّق بالفعل.');
    END IF;

    IF me.otp_locked_until IS NOT NULL AND me.otp_locked_until > now_ts THEN
        RAISE EXCEPTION 'تم قفل محاولات التوثيق مؤقتاً لمدة 15 دقيقة بسبب تكرار المحاولات الخاطئة.';
    END IF;

    IF me.otp_used_at IS NOT NULL THEN
        RAISE EXCEPTION 'تم استخدام هذا الرمز مسبقاً. يرجى طلب رمز توثيق جديد.';
    END IF;

    IF me.otp_code IS NULL OR me.otp_code = '' THEN
        RAISE EXCEPTION 'لا يوجد رمز توثيق فعال حالياً. يرجى طلب رمز جديد.';
    END IF;

    IF me.otp_expires_at IS NOT NULL AND me.otp_expires_at < now_ts THEN
        RAISE EXCEPTION 'انتهت صلاحية رمز التوثيق. يرجى طلب رمز جديد.';
    END IF;

    IF me.otp_code <> clean_code THEN
        next_attempts := COALESCE(me.otp_attempts, 0) + 1;
        UPDATE public.profiles
        SET
            otp_attempts = next_attempts,
            otp_locked_until = CASE WHEN next_attempts >= 5 THEN now_ts + INTERVAL '15 minutes' ELSE NULL END,
            updated_at = now_ts
        WHERE id = auth.uid();

        IF next_attempts >= 5 THEN
            RAISE EXCEPTION 'تم تجاوز الحد الأقصى للمحاولات الخاطئة (5). تم قفل التوثيق مؤقتاً لمدة 15 دقيقة.';
        END IF;

        RAISE EXCEPTION 'رمز التوثيق غير صحيح. المحاولة % من 5.', next_attempts;
    END IF;

    UPDATE public.profiles
    SET
        mobile_verified = TRUE,
        phone_verified_at = now_ts,
        otp_used_at = now_ts,
        otp_code = NULL,
        otp_expires_at = NULL,
        otp_attempts = 0,
        otp_locked_until = NULL,
        updated_at = now_ts
    WHERE id = auth.uid();

    RETURN jsonb_build_object(
        'success', true,
        'verified', true,
        'phone_verified_at', now_ts,
        'message', 'تم توثيق رقم الهاتف بنجاح. حسابك جاهز للانتقال إلى الاشتراك المدفوع.'
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

GRANT EXECUTE ON FUNCTION public.verify_mobile_otp_secure(TEXT) TO authenticated;

-- 12. Request Paid Subscription Upgrade or Renewal RPC
CREATE OR REPLACE FUNCTION public.request_paid_subscription(p_kind TEXT DEFAULT 'upgrade')
RETURNS JSONB AS $$
DECLARE
    me RECORD;
    now_ts TIMESTAMPTZ := NOW();
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'يجب تسجيل الدخول أولاً.';
    END IF;

    SELECT id, lawyer_id, mobile_verified
    INTO me
    FROM public.profiles
    WHERE id = auth.uid();

    IF NOT FOUND OR me.lawyer_id IS NOT NULL THEN
        RAISE EXCEPTION 'طلب الانتقال إلى الاشتراك المدفوع متاح للمحامي صاحب الاشتراك فقط.';
    END IF;

    IF lower(COALESCE(p_kind, 'upgrade')) = 'renewal' THEN
        UPDATE public.profiles
        SET
            renewal_requested_at = now_ts,
            paid_subscription_requested_at = COALESCE(paid_subscription_requested_at, now_ts),
            paid_subscription_request_status = 'requested',
            updated_at = now_ts
        WHERE id = auth.uid();
    ELSE
        UPDATE public.profiles
        SET
            paid_subscription_requested_at = now_ts,
            paid_subscription_request_status = 'requested',
            updated_at = now_ts
        WHERE id = auth.uid();
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'mobile_verified', COALESCE(me.mobile_verified, FALSE),
        'message', CASE
            WHEN COALESCE(me.mobile_verified, FALSE) = TRUE
                THEN 'تم تسجيل طلب الاشتراك المدفوع بنجاح. يرجى التواصل مع إدارة المنصة لتأكيد التفعيل.'
            ELSE 'تم تسجيل الطلب، لكن يرجى توثيق رقم هاتفك أولاً لأن التوثيق شرط لتفعيل الاشتراك المدفوع.'
        END
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

GRANT EXECUTE ON FUNCTION public.request_paid_subscription(TEXT) TO authenticated;

-- 13. Updated admin_manage_subscription():
--     * Enforces mobile_verified = TRUE before activating PAID subscription for a main lawyer.
--     * Supports p_phase ('trial' | 'paid') and action 'activate_paid'.
CREATE OR REPLACE FUNCTION public.admin_manage_subscription(
    p_user_id UUID,
    p_action TEXT, -- 'approve' | 'activate_paid' | 'reject' | 'update' | 'suspend' | 'reactivate'
    p_package_id TEXT DEFAULT NULL,
    p_account_limit INTEGER DEFAULT NULL,
    p_start_date TIMESTAMPTZ DEFAULT NULL,
    p_end_date TIMESTAMPTZ DEFAULT NULL,
    p_rejection_reason TEXT DEFAULT NULL,
    p_phase TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    target RECORD;
    final_pkg TEXT;
    final_limit INTEGER;
    final_status TEXT;
    final_phase TEXT;
    final_approved BOOLEAN;
    final_active BOOLEAN;
    final_approved_at TIMESTAMPTZ;
    final_end_date TIMESTAMPTZ;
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

    final_phase := lower(btrim(COALESCE(NULLIF(p_phase, ''), target.subscription_phase, CASE WHEN p_action = 'activate_paid' THEN 'paid' ELSE 'trial' END)));
    IF final_phase NOT IN ('trial', 'paid') THEN
        final_phase := 'paid';
    END IF;

    -- CRITICAL BUSINESS RULE: Moving a main lawyer to PAID subscription REQUIRES verified mobile number
    IF target.lawyer_id IS NULL
       AND (p_action = 'activate_paid' OR (p_action IN ('approve', 'update', 'reactivate') AND final_phase = 'paid' AND COALESCE(target.subscription_phase, 'trial') = 'trial'))
       AND COALESCE(target.mobile_verified, FALSE) = FALSE THEN
        RAISE EXCEPTION 'لا يمكن تفعيل الاشتراك المدفوع قبل توثيق رقم هاتف المحامي صاحب الاشتراك.';
    END IF;

    final_approved := COALESCE(target.is_approved, FALSE);
    final_active := COALESCE(target.is_active, TRUE);
    final_status := COALESCE(target.subscription_status, 'pending');
    final_approved_at := target.subscription_approved_at;
    final_end_date := COALESCE(p_end_date, target.subscription_end_date);

    IF p_action IN ('approve', 'activate_paid') THEN
        final_approved := TRUE;
        final_active := TRUE;
        final_phase := CASE WHEN p_action = 'activate_paid' THEN 'paid' ELSE final_phase END;
        final_status := CASE WHEN final_phase = 'trial' THEN 'trial' ELSE 'paid' END;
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
            WHEN final_end_date IS NOT NULL AND final_end_date::date < CURRENT_DATE THEN 'expired'
            WHEN final_phase = 'trial' THEN 'trial'
            ELSE 'paid'
        END;
        final_approved_at := COALESCE(final_approved_at, NOW());
    ELSIF p_action = 'update' THEN
        IF final_end_date IS NOT NULL AND final_end_date::date < CURRENT_DATE THEN
            final_status := 'expired';
        ELSIF final_approved AND final_active THEN
            final_status := CASE WHEN final_phase = 'trial' THEN 'trial' ELSE 'paid' END;
        END IF;
    ELSE
        RAISE EXCEPTION 'إجراء غير مدعوم: %', p_action;
    END IF;

    UPDATE public.profiles
    SET
        subscription_package_id = CASE WHEN target.lawyer_id IS NULL THEN final_pkg ELSE subscription_package_id END,
        subscription_account_limit = CASE WHEN target.lawyer_id IS NULL THEN final_limit ELSE subscription_account_limit END,
        subscription_phase = CASE WHEN target.lawyer_id IS NULL THEN final_phase ELSE subscription_phase END,
        subscription_status = final_status,
        subscription_start_date = COALESCE(p_start_date, subscription_start_date),
        subscription_end_date = final_end_date,
        trial_ends_at = CASE
            WHEN target.lawyer_id IS NULL AND final_phase = 'trial' AND p_end_date IS NOT NULL
                THEN p_end_date
            ELSE trial_ends_at
        END,
        subscription_approved_at = final_approved_at,
        paid_subscription_request_status = CASE
            WHEN p_action = 'activate_paid' OR (p_action = 'approve' AND final_phase = 'paid') THEN 'approved'
            WHEN p_action = 'reject' THEN 'rejected'
            ELSE paid_subscription_request_status
        END,
        subscription_rejection_reason = CASE
            WHEN p_action IN ('approve', 'activate_paid', 'reactivate') THEN NULL
            ELSE COALESCE(p_rejection_reason, subscription_rejection_reason)
        END,
        is_approved = final_approved,
        is_active = final_active,
        updated_at = NOW()
    WHERE id = p_user_id;

    -- Keep assistant end dates synced visually with office owner without touching their links or permissions
    IF target.lawyer_id IS NULL AND final_end_date IS NOT NULL THEN
        UPDATE public.profiles
        SET subscription_end_date = final_end_date, updated_at = NOW()
        WHERE lawyer_id = p_user_id;
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'id', p_user_id,
        'subscription_package_id', final_pkg,
        'subscription_phase', final_phase,
        'subscription_account_limit', final_limit,
        'subscription_status', final_status
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

GRANT EXECUTE ON FUNCTION public.admin_manage_subscription(UUID, TEXT, TEXT, INTEGER, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT) TO authenticated;

-- ============================================================================
-- ROLLBACK REFERENCE (Manual — DO NOT RUN unless reverting):
--   DROP TABLE IF EXISTS public.subscription_notifications;
--   DROP FUNCTION IF EXISTS public.request_mobile_verification_otp();
--   DROP FUNCTION IF EXISTS public.verify_mobile_otp_secure(TEXT);
--   DROP FUNCTION IF EXISTS public.request_paid_subscription(TEXT);
--   (Re-run supabase_subscription_plans_migration.sql to restore prior RPCs)
--   Note: Keep additive columns to preserve historical audit data safely.
-- ============================================================================
