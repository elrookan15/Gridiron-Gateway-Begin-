-- Executable rollback for 20261215010000_athlete_column_split_and_ingest_rls.sql.
-- Do not run this from the pull request. An operator runs it only to reverse a completed apply.
-- This script does not drop relations and does not delete rows.
-- It does not restore coach email, phone, or users PII column grants.
-- Missing relations are skipped so the lean production shape and the composite shape both reverse.

DO $$
BEGIN
  IF to_regclass('public.athlete_profiles') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_guard_contact_authorized ON public.athlete_profiles';
    EXECUTE 'DROP TRIGGER IF EXISTS trg_guard_contact_authorized_insert ON public.athlete_profiles';
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.fn_guard_contact_authorized();
DROP FUNCTION IF EXISTS public.fn_guard_contact_authorized_insert();
DROP FUNCTION IF EXISTS public.athlete_private_academics();
DROP FUNCTION IF EXISTS public.users_own_contact();

DO $$
BEGIN
  IF to_regclass('public.users') IS NULL THEN
    RAISE NOTICE 'users absent on this schema; users policy restore deferred';
    RETURN;
  END IF;
  EXECUTE 'DROP POLICY IF EXISTS users_select_authenticated ON public.users';
  EXECUTE 'DROP POLICY IF EXISTS "Users can view public user profiles" ON public.users';
  EXECUTE $pol$
    CREATE POLICY "Users can view public user profiles"
      ON public.users
      FOR SELECT
      TO authenticated
      USING (true)
  $pol$;
END $$;

DO $$
BEGIN
  IF to_regclass('public.college_coaches') IS NULL THEN
    RAISE NOTICE 'college_coaches absent on this schema; coach policy restore deferred';
    RETURN;
  END IF;
  EXECUTE 'DROP POLICY IF EXISTS college_coaches_public_read ON public.college_coaches';
  EXECUTE 'DROP POLICY IF EXISTS "college_coaches_public_read" ON public.college_coaches';
  EXECUTE $pol$
    CREATE POLICY "college_coaches_public_read"
      ON public.college_coaches
      FOR SELECT
      TO anon, authenticated
      USING (true)
  $pol$;
END $$;

DO $$
BEGIN
  IF to_regclass('public.program_directory') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS program_directory_public_read ON public.program_directory';
  END IF;
  IF to_regclass('public.coaching_staff') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS coaching_staff_public_read ON public.coaching_staff';
  END IF;
END $$;
