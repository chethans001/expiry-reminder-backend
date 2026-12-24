-- ============================================================================
-- Expiry Reminder: PostgreSQL Row Level Security (RLS) Policies
-- ============================================================================
-- Purpose:
--   Enforce database-level user isolation for the `prisma` backend role across
--   all 7 public tables, using transaction-local session variables:
--     - app.rls_role = 'user' | 'system'
--     - app.current_user_id = '<positive_integer>'
--   NOTE: Requires `FORCE ROW LEVEL SECURITY` because `prisma` owns 6 tables.
--   Do NOT run without deploying the backend `rlsContext` + `$extends` update
--   first, or `prisma` queries without transaction-local context will be denied.
-- ============================================================================

BEGIN;

-- 1. Revoke all direct PostgREST access from anon & authenticated
REVOKE ALL ON TABLE
  public.users,
  public.categories,
  public.products,
  public.notifications,
  public.notification_preferences,
  public.activity_logs,
  public.device_tokens
FROM anon, authenticated;

-- 2. Enable and FORCE RLS on all 7 public tables
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users FORCE ROW LEVEL SECURITY;

ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories FORCE ROW LEVEL SECURITY;

ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products FORCE ROW LEVEL SECURITY;

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications FORCE ROW LEVEL SECURITY;

ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_preferences FORCE ROW LEVEL SECURITY;

ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs FORCE ROW LEVEL SECURITY;

ALTER TABLE public.device_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_tokens FORCE ROW LEVEL SECURITY;

-- 3. Drop old/unrestricted policies
DROP POLICY IF EXISTS "Allow backend device token access" ON public.device_tokens;
DROP POLICY IF EXISTS "rls_users_isolation" ON public.users;
DROP POLICY IF EXISTS "rls_categories_select" ON public.categories;
DROP POLICY IF EXISTS "rls_categories_write" ON public.categories;
DROP POLICY IF EXISTS "rls_products_isolation" ON public.products;
DROP POLICY IF EXISTS "rls_notifications_isolation" ON public.notifications;
DROP POLICY IF EXISTS "rls_notification_preferences_isolation" ON public.notification_preferences;
DROP POLICY IF EXISTS "rls_activity_logs_isolation" ON public.activity_logs;
DROP POLICY IF EXISTS "rls_device_tokens_isolation" ON public.device_tokens;

-- 4. Restrictive policies for `prisma` role
--    Fail-closed: missing or non-numeric app.current_user_id is always rejected.

-- users
CREATE POLICY "rls_users_isolation" ON public.users
  FOR ALL TO prisma
  USING (
    current_setting('app.rls_role', true) = 'system'
    OR (
      current_setting('app.rls_role', true) = 'user'
      AND NULLIF(current_setting('app.current_user_id', true), '') ~ '^[0-9]+$'
      AND id = NULLIF(current_setting('app.current_user_id', true), '')::int
    )
  )
  WITH CHECK (
    current_setting('app.rls_role', true) = 'system'
    OR (
      current_setting('app.rls_role', true) = 'user'
      AND NULLIF(current_setting('app.current_user_id', true), '') ~ '^[0-9]+$'
      AND id = NULLIF(current_setting('app.current_user_id', true), '')::int
    )
  );

-- categories (users can read defaults + own categories; write only own non-default categories)
CREATE POLICY "rls_categories_select" ON public.categories
  FOR SELECT TO prisma
  USING (
    current_setting('app.rls_role', true) = 'system'
    OR (
      current_setting('app.rls_role', true) = 'user'
      AND NULLIF(current_setting('app.current_user_id', true), '') ~ '^[0-9]+$'
      AND (
        "isDefault" = true
        OR "userId" = NULLIF(current_setting('app.current_user_id', true), '')::int
      )
    )
  );

CREATE POLICY "rls_categories_insert" ON public.categories
  FOR INSERT TO prisma
  WITH CHECK (
    current_setting('app.rls_role', true) = 'system'
    OR (
      current_setting('app.rls_role', true) = 'user'
      AND NULLIF(current_setting('app.current_user_id', true), '') ~ '^[0-9]+$'
      AND "isDefault" = false
      AND "userId" = NULLIF(current_setting('app.current_user_id', true), '')::int
    )
  );

CREATE POLICY "rls_categories_update" ON public.categories
  FOR UPDATE TO prisma
  USING (
    current_setting('app.rls_role', true) = 'system'
    OR (
      current_setting('app.rls_role', true) = 'user'
      AND NULLIF(current_setting('app.current_user_id', true), '') ~ '^[0-9]+$'
      AND "isDefault" = false
      AND "userId" = NULLIF(current_setting('app.current_user_id', true), '')::int
    )
  )
  WITH CHECK (
    current_setting('app.rls_role', true) = 'system'
    OR (
      current_setting('app.rls_role', true) = 'user'
      AND NULLIF(current_setting('app.current_user_id', true), '') ~ '^[0-9]+$'
      AND "isDefault" = false
      AND "userId" = NULLIF(current_setting('app.current_user_id', true), '')::int
    )
  );

CREATE POLICY "rls_categories_delete" ON public.categories
  FOR DELETE TO prisma
  USING (
    current_setting('app.rls_role', true) = 'system'
    OR (
      current_setting('app.rls_role', true) = 'user'
      AND NULLIF(current_setting('app.current_user_id', true), '') ~ '^[0-9]+$'
      AND "isDefault" = false
      AND "userId" = NULLIF(current_setting('app.current_user_id', true), '')::int
    )
  );

-- products
CREATE POLICY "rls_products_isolation" ON public.products
  FOR ALL TO prisma
  USING (
    current_setting('app.rls_role', true) = 'system'
    OR (
      current_setting('app.rls_role', true) = 'user'
      AND NULLIF(current_setting('app.current_user_id', true), '') ~ '^[0-9]+$'
      AND "userId" = NULLIF(current_setting('app.current_user_id', true), '')::int
    )
  )
  WITH CHECK (
    current_setting('app.rls_role', true) = 'system'
    OR (
      current_setting('app.rls_role', true) = 'user'
      AND NULLIF(current_setting('app.current_user_id', true), '') ~ '^[0-9]+$'
      AND "userId" = NULLIF(current_setting('app.current_user_id', true), '')::int
    )
  );

-- notifications
CREATE POLICY "rls_notifications_isolation" ON public.notifications
  FOR ALL TO prisma
  USING (
    current_setting('app.rls_role', true) = 'system'
    OR (
      current_setting('app.rls_role', true) = 'user'
      AND NULLIF(current_setting('app.current_user_id', true), '') ~ '^[0-9]+$'
      AND "userId" = NULLIF(current_setting('app.current_user_id', true), '')::int
    )
  )
  WITH CHECK (
    current_setting('app.rls_role', true) = 'system'
    OR (
      current_setting('app.rls_role', true) = 'user'
      AND NULLIF(current_setting('app.current_user_id', true), '') ~ '^[0-9]+$'
      AND "userId" = NULLIF(current_setting('app.current_user_id', true), '')::int
    )
  );

-- notification_preferences
CREATE POLICY "rls_notification_preferences_isolation" ON public.notification_preferences
  FOR ALL TO prisma
  USING (
    current_setting('app.rls_role', true) = 'system'
    OR (
      current_setting('app.rls_role', true) = 'user'
      AND NULLIF(current_setting('app.current_user_id', true), '') ~ '^[0-9]+$'
      AND "userId" = NULLIF(current_setting('app.current_user_id', true), '')::int
    )
  )
  WITH CHECK (
    current_setting('app.rls_role', true) = 'system'
    OR (
      current_setting('app.rls_role', true) = 'user'
      AND NULLIF(current_setting('app.current_user_id', true), '') ~ '^[0-9]+$'
      AND "userId" = NULLIF(current_setting('app.current_user_id', true), '')::int
    )
  );

-- activity_logs
CREATE POLICY "rls_activity_logs_isolation" ON public.activity_logs
  FOR ALL TO prisma
  USING (
    current_setting('app.rls_role', true) = 'system'
    OR (
      current_setting('app.rls_role', true) = 'user'
      AND NULLIF(current_setting('app.current_user_id', true), '') ~ '^[0-9]+$'
      AND "userId" = NULLIF(current_setting('app.current_user_id', true), '')::int
    )
  )
  WITH CHECK (
    current_setting('app.rls_role', true) = 'system'
    OR (
      current_setting('app.rls_role', true) = 'user'
      AND NULLIF(current_setting('app.current_user_id', true), '') ~ '^[0-9]+$'
      AND "userId" = NULLIF(current_setting('app.current_user_id', true), '')::int
    )
  );

-- device_tokens
CREATE POLICY "rls_device_tokens_isolation" ON public.device_tokens
  FOR ALL TO prisma
  USING (
    current_setting('app.rls_role', true) = 'system'
    OR (
      current_setting('app.rls_role', true) = 'user'
      AND NULLIF(current_setting('app.current_user_id', true), '') ~ '^[0-9]+$'
      AND "userId" = NULLIF(current_setting('app.current_user_id', true), '')::int
    )
  )
  WITH CHECK (
    current_setting('app.rls_role', true) = 'system'
    OR (
      current_setting('app.rls_role', true) = 'user'
      AND NULLIF(current_setting('app.current_user_id', true), '') ~ '^[0-9]+$'
      AND "userId" = NULLIF(current_setting('app.current_user_id', true), '')::int
    )
  );

COMMIT;
