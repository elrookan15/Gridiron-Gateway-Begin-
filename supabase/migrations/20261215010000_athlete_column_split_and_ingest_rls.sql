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
    RAISE NOTICE 'athlete_profiles missing; skipping column split';
    RETURN;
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
    RAISE NOTICE 'athlete_profiles has no known scouting columns; leaving select revoked';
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
    RETURN;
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
    RAISE NOTICE 'athlete_profiles academic columns missing; skipping owner academic function';
    RETURN;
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
    RETURN;
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'athlete_profiles'
      AND column_name = 'contact_authorized'
  ) THEN
    RAISE NOTICE 'contact_authorized missing; skipping COPPA update guard';
    RETURN;
  END IF;

  EXECUTE 'REVOKE UPDATE (contact_authorized) ON TABLE public.athlete_profiles FROM PUBLIC, anon, authenticated';

  EXECUTE $fn$
    CREATE OR REPLACE FUNCTION public.fn_guard_contact_authorized()
    RETURNS TRIGGER
    LANGUAGE plpgsql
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
    RAISE NOTICE 'program_directory missing; skipping RLS';
    RETURN;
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
    RAISE NOTICE 'coaching_staff missing; skipping RLS';
    RETURN;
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
    RAISE NOTICE 'college_coaches missing; skipping contact column split';
    RETURN;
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
END $$;

-- Rollback notes (operator, after merge; do not apply this migration live from the PR):
-- 1. DROP TRIGGER IF EXISTS trg_guard_contact_authorized ON public.athlete_profiles;
-- 2. DROP FUNCTION IF EXISTS public.fn_guard_contact_authorized();
-- 3. Re-apply the prior directory policies from 20260909140000_directory_public_read_rls.sql.
-- 4. Column grants removed here are not reconstructed automatically. Restore anon SELECT
--    only from the grants that existed before this migration, and only if the operator
--    accepts public coach email and phone again.
-- 5. DROP FUNCTION IF EXISTS public.athlete_private_academics();
-- This file does not drop relations and does not delete rows.
