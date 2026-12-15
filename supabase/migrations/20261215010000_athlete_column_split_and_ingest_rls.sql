-- =============================================================================
-- Gridiron Gateway — public scouting columns vs private academics/contact
-- Forward-only and idempotent. Do not apply to a live project from this PR.
-- Public recruiting reads keep scouting columns. GPA, SAT, ACT, NCAA id,
-- coach email/phone, and ingest contact fields stay off PUBLIC/anon grants.
-- Pre-existing column grants survive a table-level REVOKE SELECT, so every
-- present column is revoked per column from PUBLIC, anon, and authenticated
-- before the allowlist is granted again.
-- =============================================================================

DO $$
DECLARE
  scouting_columns text[] := ARRAY[
    'athlete_id',
    'user_id',
    'first_name',
    'last_name',
    'grad_year',
    'grad_class',
    'primary_position',
    'secondary_position',
    'state',
    'city_state',
    'high_school',
    'star_rating',
    'true_speed_mph',
    'cognition_score',
    'height_inches',
    'weight_lbs',
    'forty_yard_dash',
    'vertical_jump_inches',
    'position_tier'
  ];
  present text[];
  grant_list text;
  col text;
BEGIN
  IF to_regclass('public.athlete_profiles') IS NULL THEN
    RAISE EXCEPTION 'athlete_profiles missing; refusing to skip column split';
  END IF;

  EXECUTE 'ALTER TABLE public.athlete_profiles ENABLE ROW LEVEL SECURITY';
  EXECUTE 'REVOKE SELECT ON TABLE public.athlete_profiles FROM PUBLIC, anon, authenticated';

  FOR col IN
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'athlete_profiles'
  LOOP
    EXECUTE format(
      'REVOKE SELECT (%I) ON TABLE public.athlete_profiles FROM PUBLIC, anon, authenticated',
      col
    );
  END LOOP;

  SELECT coalesce(array_agg(column_name ORDER BY column_name), ARRAY[]::text[])
    INTO present
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'athlete_profiles'
    AND column_name = ANY (scouting_columns);

  IF array_length(present, 1) IS NULL THEN
    RAISE EXCEPTION 'athlete_profiles has no known scouting columns';
  ELSE
    SELECT string_agg(format('%I', column_name), ', ')
      INTO grant_list
    FROM unnest(present) AS column_name;
    EXECUTE format(
      'GRANT SELECT (%s) ON TABLE public.athlete_profiles TO anon, authenticated',
      grant_list
    );
  END IF;

  EXECUTE 'DROP POLICY IF EXISTS athlete_profiles_public_read ON public.athlete_profiles';
  EXECUTE $pol$
    CREATE POLICY athlete_profiles_public_read
      ON public.athlete_profiles
      FOR SELECT
      TO anon, authenticated
      USING (true)
  $pol$;
END $$;

DO $$
BEGIN
  IF to_regclass('public.athlete_profiles') IS NULL THEN
    RAISE EXCEPTION 'athlete_profiles missing; refusing to skip academic function';
  END IF;
  IF (
    SELECT count(*) FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'athlete_profiles'
      AND column_name IN (
        'user_id',
        'ncaa_eligibility_id',
        'cumulative_gpa',
        'core_ncaa_gpa',
        'sat_score',
        'act_score'
      )
  ) <> 6 THEN
    RAISE EXCEPTION 'athlete_profiles academic columns missing; refusing to skip owner academic function';
  END IF;

  EXECUTE $fn$
    CREATE OR REPLACE FUNCTION public.athlete_private_academics()
    RETURNS TABLE (
      user_id uuid,
      ncaa_eligibility_id text,
      cumulative_gpa numeric,
      core_ncaa_gpa numeric,
      sat_score integer,
      act_score integer
    )
    LANGUAGE sql
    SECURITY DEFINER
    SET search_path = public
    AS $body$
      SELECT
        p.user_id,
        p.ncaa_eligibility_id,
        p.cumulative_gpa,
        p.core_ncaa_gpa,
        p.sat_score,
        p.act_score
      FROM public.athlete_profiles p
      WHERE p.user_id = auth.uid()
    $body$
  $fn$;

  EXECUTE 'REVOKE ALL ON FUNCTION public.athlete_private_academics() FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.athlete_private_academics() TO authenticated';
END $$;

DO $$
BEGIN
  IF to_regclass('public.athlete_profiles') IS NULL THEN
    RAISE EXCEPTION 'athlete_profiles missing; refusing to skip COPPA update guard';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'athlete_profiles'
      AND column_name = 'contact_authorized'
  ) THEN
    RAISE EXCEPTION 'contact_authorized missing; refusing to skip COPPA update guard';
  END IF;

  EXECUTE 'REVOKE UPDATE (contact_authorized) ON TABLE public.athlete_profiles FROM PUBLIC, anon, authenticated';

  EXECUTE $fn$
    CREATE OR REPLACE FUNCTION public.fn_guard_contact_authorized()
    RETURNS TRIGGER
    LANGUAGE plpgsql
    SET search_path = public, pg_temp
    AS $body$
    BEGIN
      IF NEW.contact_authorized IS DISTINCT FROM OLD.contact_authorized
         AND pg_trigger_depth() < 2 THEN
        RAISE EXCEPTION 'contact_authorized may change only through the parental consent trigger'
          USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    END;
    $body$
  $fn$;

  EXECUTE 'DROP TRIGGER IF EXISTS trg_guard_contact_authorized ON public.athlete_profiles';
  EXECUTE $trg$
    CREATE TRIGGER trg_guard_contact_authorized
      BEFORE UPDATE OF contact_authorized ON public.athlete_profiles
      FOR EACH ROW
      EXECUTE FUNCTION public.fn_guard_contact_authorized()
  $trg$;
END $$;

DO $$
DECLARE
  public_columns text[] := ARRAY[
    'id',
    'cfbd_id',
    'institution_name',
    'mascot',
    'abbreviation',
    'conference',
    'classification',
    'city',
    'state',
    'stadium_capacity',
    'primary_color_hex',
    'secondary_color_hex',
    'athletics_base_url',
    'data_source',
    'last_synced_at'
  ];
  present text[];
  grant_list text;
  col text;
BEGIN
  IF to_regclass('public.program_directory') IS NULL THEN
    RAISE EXCEPTION 'program_directory missing; refusing to skip RLS';
  END IF;

  EXECUTE 'ALTER TABLE public.program_directory ENABLE ROW LEVEL SECURITY';
  EXECUTE 'REVOKE ALL ON TABLE public.program_directory FROM PUBLIC, anon, authenticated';

  FOR col IN
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'program_directory'
  LOOP
    EXECUTE format(
      'REVOKE SELECT (%I) ON TABLE public.program_directory FROM PUBLIC, anon, authenticated',
      col
    );
  END LOOP;

  SELECT coalesce(array_agg(column_name ORDER BY column_name), ARRAY[]::text[])
    INTO present
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'program_directory'
    AND column_name = ANY (public_columns);

  IF array_length(present, 1) IS NOT NULL THEN
    SELECT string_agg(format('%I', column_name), ', ')
      INTO grant_list
    FROM unnest(present) AS column_name;
    EXECUTE format(
      'GRANT SELECT (%s) ON TABLE public.program_directory TO anon, authenticated',
      grant_list
    );
  END IF;

  EXECUTE 'DROP POLICY IF EXISTS program_directory_public_read ON public.program_directory';
  EXECUTE $pol$
    CREATE POLICY program_directory_public_read
      ON public.program_directory
      FOR SELECT
      TO anon, authenticated
      USING (true)
  $pol$;
END $$;

DO $$
DECLARE
  public_columns text[] := ARRAY[
    'id',
    'program_id',
    'full_name',
    'title',
    'role_category',
    'twitter_handle',
    'staff_page_url',
    'source',
    'last_verified_at',
    'is_active'
  ];
  present text[];
  grant_list text;
  col text;
BEGIN
  IF to_regclass('public.coaching_staff') IS NULL THEN
    RAISE EXCEPTION 'coaching_staff missing; refusing to skip RLS';
  END IF;

  EXECUTE 'ALTER TABLE public.coaching_staff ENABLE ROW LEVEL SECURITY';
  EXECUTE 'REVOKE ALL ON TABLE public.coaching_staff FROM PUBLIC, anon, authenticated';

  FOR col IN
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'coaching_staff'
  LOOP
    EXECUTE format(
      'REVOKE SELECT (%I) ON TABLE public.coaching_staff FROM PUBLIC, anon, authenticated',
      col
    );
  END LOOP;

  SELECT coalesce(array_agg(column_name ORDER BY column_name), ARRAY[]::text[])
    INTO present
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'coaching_staff'
    AND column_name = ANY (public_columns);

  IF array_length(present, 1) IS NOT NULL THEN
    SELECT string_agg(format('%I', column_name), ', ')
      INTO grant_list
    FROM unnest(present) AS column_name;
    EXECUTE format(
      'GRANT SELECT (%s) ON TABLE public.coaching_staff TO anon, authenticated',
      grant_list
    );
  END IF;

  EXECUTE 'DROP POLICY IF EXISTS coaching_staff_public_read ON public.coaching_staff';
  EXECUTE $pol$
    CREATE POLICY coaching_staff_public_read
      ON public.coaching_staff
      FOR SELECT
      TO anon, authenticated
      USING (is_active = true)
  $pol$;
END $$;

DO $$
DECLARE
  public_columns text[] := ARRAY[
    'coach_id',
    'school_id',
    'full_name',
    'title',
    'twitter_handle',
    'source_url',
    'last_verified_at'
  ];
  present text[];
  grant_list text;
  col text;
BEGIN
  IF to_regclass('public.college_coaches') IS NULL THEN
    RAISE EXCEPTION 'college_coaches missing; refusing to skip contact column split';
  END IF;

  EXECUTE 'ALTER TABLE public.college_coaches ENABLE ROW LEVEL SECURITY';
  EXECUTE 'REVOKE SELECT ON TABLE public.college_coaches FROM PUBLIC, anon, authenticated';

  FOR col IN
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'college_coaches'
  LOOP
    EXECUTE format(
      'REVOKE SELECT (%I) ON TABLE public.college_coaches FROM PUBLIC, anon, authenticated',
      col
    );
  END LOOP;

  SELECT coalesce(array_agg(column_name ORDER BY column_name), ARRAY[]::text[])
    INTO present
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'college_coaches'
    AND column_name = ANY (public_columns);

  IF array_length(present, 1) IS NOT NULL THEN
    SELECT string_agg(format('%I', column_name), ', ')
      INTO grant_list
    FROM unnest(present) AS column_name;
    EXECUTE format(
      'GRANT SELECT (%s) ON TABLE public.college_coaches TO anon, authenticated',
      grant_list
    );
  END IF;

  EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.college_coaches FROM PUBLIC, anon, authenticated';
  EXECUTE 'DROP POLICY IF EXISTS college_coaches_public_read ON public.college_coaches';
  EXECUTE $pol$
    CREATE POLICY college_coaches_public_read
      ON public.college_coaches
      FOR SELECT
      TO anon, authenticated
      USING (true)
  $pol$;
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'college_coaches'
      AND policyname = 'college_coaches_public_read'
  ) THEN
    RAISE EXCEPTION 'college_coaches_public_read policy was not created';
  END IF;
END $$;

DO $$
BEGIN
  EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.athlete_profiles FROM PUBLIC, anon, authenticated';
  EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.program_directory FROM PUBLIC, anon, authenticated';
  EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.coaching_staff FROM PUBLIC, anon, authenticated';

  EXECUTE $fn$
    CREATE OR REPLACE FUNCTION public.fn_guard_contact_authorized_insert()
    RETURNS TRIGGER
    LANGUAGE plpgsql
    SET search_path = public, pg_temp
    AS $body$
    BEGIN
      IF NEW.contact_authorized IS TRUE THEN
        RAISE EXCEPTION 'contact_authorized cannot be set on insert'
          USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    END;
    $body$
  $fn$;
  EXECUTE 'REVOKE ALL ON FUNCTION public.fn_guard_contact_authorized() FROM PUBLIC, anon, authenticated';
  EXECUTE 'REVOKE ALL ON FUNCTION public.fn_guard_contact_authorized_insert() FROM PUBLIC, anon, authenticated';
  EXECUTE 'DROP TRIGGER IF EXISTS trg_guard_contact_authorized_insert ON public.athlete_profiles';
  EXECUTE $trg$
    CREATE TRIGGER trg_guard_contact_authorized_insert
      BEFORE INSERT ON public.athlete_profiles
      FOR EACH ROW
      EXECUTE FUNCTION public.fn_guard_contact_authorized_insert()
  $trg$;
END $$;

DO $$
DECLARE
  public_columns text[] := ARRAY[
    'id',
    'role',
    'guardian_id',
    'first_name',
    'last_name',
    'created_at',
    'updated_at'
  ];
  present text[];
  grant_list text;
  col text;
BEGIN
  IF to_regclass('public.users') IS NULL THEN
    RAISE EXCEPTION 'users missing; refusing to skip PII and role lock';
  END IF;

  EXECUTE 'ALTER TABLE public.users ENABLE ROW LEVEL SECURITY';
  EXECUTE 'REVOKE ALL ON TABLE public.users FROM PUBLIC, anon, authenticated';

  FOR col IN
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'users'
  LOOP
    EXECUTE format('REVOKE SELECT (%I) ON TABLE public.users FROM PUBLIC, anon, authenticated', col);
    EXECUTE format('REVOKE UPDATE (%I) ON TABLE public.users FROM PUBLIC, anon, authenticated', col);
  END LOOP;

  SELECT coalesce(array_agg(column_name ORDER BY column_name), ARRAY[]::text[])
    INTO present
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'users'
    AND column_name = ANY (public_columns);

  IF array_length(present, 1) IS NULL THEN
    RAISE EXCEPTION 'users has no public name columns';
  END IF;

  SELECT string_agg(format('%I', column_name), ', ')
    INTO grant_list
  FROM unnest(present) AS column_name;
  EXECUTE format('GRANT SELECT (%s) ON TABLE public.users TO authenticated', grant_list);
  EXECUTE 'GRANT UPDATE (first_name, last_name, phone) ON TABLE public.users TO authenticated';

  EXECUTE 'DROP POLICY IF EXISTS "Users can view public user profiles" ON public.users';
  EXECUTE 'DROP POLICY IF EXISTS users_select_authenticated ON public.users';
  EXECUTE $pol$
    CREATE POLICY users_select_authenticated
      ON public.users
      FOR SELECT
      TO authenticated
      USING (true)
  $pol$;

  EXECUTE $fn$
    CREATE OR REPLACE FUNCTION public.users_own_contact()
    RETURNS TABLE (email text, phone text, date_of_birth date)
    LANGUAGE sql
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $body$
      SELECT u.email, u.phone, u.date_of_birth
      FROM public.users u
      WHERE u.id = auth.uid()
    $body$
  $fn$;
  EXECUTE 'REVOKE ALL ON FUNCTION public.users_own_contact() FROM PUBLIC, anon';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.users_own_contact() TO authenticated';
END $$;

-- Rollback notes (operator, after merge; do not apply this migration live from the PR):
-- Run supabase/rollbacks/20261215010000_athlete_column_split_and_ingest_rls.rollback.sql
-- only after an operator decides to reverse a completed apply. That file drops the new
-- triggers and functions and restores the prior users and directory read policies.
-- Column grants removed here are not reconstructed automatically.
-- This file does not drop relations and does not delete rows.
