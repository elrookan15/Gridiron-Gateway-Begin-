BEGIN;

-- =============================================================================
-- Gridiron Gateway — public scouting columns vs private academics/contact
-- Forward-only and idempotent. Do not apply to a live project from this PR.
-- Merging this pull request does not apply the migration. The next operator
-- `supabase db push` applies every pending migration, including this file.
-- Apply is operator-only. Do not merge until that apply is authorized.
-- Public recruiting reads keep scouting columns. GPA, SAT, ACT, NCAA id,
-- coach email/phone, and ingest contact fields stay off PUBLIC/anon grants.
-- Pre-existing column grants survive a table-level REVOKE SELECT, so every
-- present column is revoked per column from PUBLIC, anon, and authenticated
-- before the allowlist is granted again.
-- =============================================================================

DO $$
BEGIN
  CREATE TABLE IF NOT EXISTS public.gridiron_rls_privilege_snapshot (
    grantor text NOT NULL DEFAULT '',
    grantee text NOT NULL,
    table_name text NOT NULL,
    privilege_type text NOT NULL,
    column_name text NOT NULL DEFAULT '',
    PRIMARY KEY (grantor, grantee, table_name, privilege_type, column_name)
  );
  ALTER TABLE public.gridiron_rls_privilege_snapshot ADD COLUMN IF NOT EXISTS grantor text NOT NULL DEFAULT '';
  CREATE TABLE IF NOT EXISTS public.gridiron_rls_apply_state (
    applied boolean NOT NULL
  );
  CREATE TABLE IF NOT EXISTS public.gridiron_rls_function_snapshot (
    proname text PRIMARY KEY,
    definition text NOT NULL
  );
  CREATE TABLE IF NOT EXISTS public.gridiron_rls_trigger_snapshot (
    tgname text NOT NULL,
    definition text NOT NULL,
    PRIMARY KEY (tgname)
  );
  CREATE TABLE IF NOT EXISTS public.gridiron_rls_policy_snapshot (
    tablename text NOT NULL,
    policyname text NOT NULL,
    permissive text NOT NULL,
    roles text[] NOT NULL,
    cmd text NOT NULL,
    qual text,
    with_check text,
    PRIMARY KEY (tablename, policyname)
  );
  REVOKE ALL ON TABLE public.gridiron_rls_privilege_snapshot FROM PUBLIC, anon, authenticated;
  REVOKE ALL ON TABLE public.gridiron_rls_policy_snapshot FROM PUBLIC, anon, authenticated;
  REVOKE ALL ON TABLE public.gridiron_rls_apply_state FROM PUBLIC, anon, authenticated;
  REVOKE ALL ON TABLE public.gridiron_rls_function_snapshot FROM PUBLIC, anon, authenticated;
  REVOKE ALL ON TABLE public.gridiron_rls_trigger_snapshot FROM PUBLIC, anon, authenticated;
  ALTER TABLE public.gridiron_rls_privilege_snapshot ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.gridiron_rls_policy_snapshot ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.gridiron_rls_apply_state ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.gridiron_rls_function_snapshot ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.gridiron_rls_trigger_snapshot ENABLE ROW LEVEL SECURITY;

  IF EXISTS (SELECT 1 FROM public.gridiron_rls_privilege_snapshot)
     AND EXISTS (SELECT 1 FROM public.gridiron_rls_apply_state WHERE applied)
     AND to_regclass('public.athlete_profiles') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_policies
       WHERE schemaname = 'public'
         AND tablename = 'athlete_profiles'
         AND policyname = 'athlete_profiles_self_update'
     ) THEN
    RAISE EXCEPTION 'stale RLS snapshot remains after an incomplete rollback; re-apply refused';
  END IF;

  -- Capture once when apply_state is absent. Privilege rows without apply_state are a
  -- coupling mismatch — abort rather than dual-insert or mark applied on a partial snap.
  IF EXISTS (SELECT 1 FROM public.gridiron_rls_privilege_snapshot)
     AND NOT EXISTS (SELECT 1 FROM public.gridiron_rls_apply_state) THEN
    RAISE EXCEPTION 'privilege snapshot exists without apply_state; capture coupling refused';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.gridiron_rls_apply_state) THEN
    IF EXISTS (
      SELECT 1
      FROM information_schema.table_privileges
      WHERE table_schema = 'public'
        AND table_name IN ('athlete_profiles', 'college_coaches', 'program_directory', 'coaching_staff', 'users')
        AND grantee IN ('anon', 'authenticated', 'PUBLIC')
      GROUP BY grantee, table_name, privilege_type
      HAVING count(DISTINCT grantor) > 1
    ) OR EXISTS (
      SELECT 1
      FROM information_schema.column_privileges
      WHERE table_schema = 'public'
        AND table_name IN ('athlete_profiles', 'college_coaches', 'program_directory', 'coaching_staff', 'users')
        AND grantee IN ('anon', 'authenticated', 'PUBLIC')
      GROUP BY grantee, table_name, privilege_type, column_name
      HAVING count(DISTINCT grantor) > 1
    ) THEN
      RAISE EXCEPTION 'dual-grantor privilege capture is ambiguous; apply refused';
    END IF;

    INSERT INTO public.gridiron_rls_privilege_snapshot (grantor, grantee, table_name, privilege_type, column_name)
    SELECT grantor, grantee, table_name, privilege_type, ''
    FROM information_schema.table_privileges
    WHERE table_schema = 'public'
      AND table_name IN ('athlete_profiles', 'college_coaches', 'program_directory', 'coaching_staff', 'users')
      AND grantee IN ('anon', 'authenticated', 'PUBLIC')
    ON CONFLICT DO NOTHING;

    INSERT INTO public.gridiron_rls_privilege_snapshot (grantor, grantee, table_name, privilege_type, column_name)
    SELECT grantor, grantee, table_name, privilege_type, column_name
    FROM information_schema.column_privileges
    WHERE table_schema = 'public'
      AND table_name IN ('athlete_profiles', 'college_coaches', 'program_directory', 'coaching_staff', 'users')
      AND grantee IN ('anon', 'authenticated', 'PUBLIC')
    ON CONFLICT DO NOTHING;

    INSERT INTO public.gridiron_rls_policy_snapshot (tablename, policyname, permissive, roles, cmd, qual, with_check)
    SELECT tablename, policyname, permissive, roles, cmd, qual, with_check
    FROM pg_policies
    WHERE schemaname = 'public'
    ON CONFLICT DO NOTHING;

    IF (SELECT count(*) FROM public.gridiron_rls_privilege_snapshot WHERE column_name = '')
       <> (
         SELECT count(*) FROM information_schema.table_privileges
         WHERE table_schema = 'public'
           AND table_name IN ('athlete_profiles', 'college_coaches', 'program_directory', 'coaching_staff', 'users')
           AND grantee IN ('anon', 'authenticated', 'PUBLIC')
       ) THEN
      RAISE EXCEPTION 'privilege snapshot does not match live table grants';
    END IF;
    IF (SELECT count(*) FROM public.gridiron_rls_policy_snapshot)
       <> (SELECT count(*) FROM pg_policies WHERE schemaname = 'public') THEN
      RAISE EXCEPTION 'policy snapshot does not match live policies';
    END IF;

    INSERT INTO public.gridiron_rls_function_snapshot (proname, definition)
    SELECT p.proname, pg_get_functiondef(p.oid)
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'fn_guard_contact_authorized',
        'fn_guard_contact_authorized_insert',
        'fn_athlete_owner_match',
        'athlete_assert_self',
        'athlete_self_update_allowed',
        'athlete_private_academics',
        'users_own_contact',
        'users_own_authorization',
        'fn_revoke_contact_authorization',
        'fn_apply_parental_consent_authorization',
        'gridiron_rewrite_users_role_expr'
      )
    ON CONFLICT DO NOTHING;

    INSERT INTO public.gridiron_rls_trigger_snapshot (tgname, definition)
    SELECT t.tgname, pg_get_triggerdef(t.oid)
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND NOT t.tgisinternal
      AND t.tgname IN (
        'trg_guard_contact_authorized',
        'trg_guard_contact_authorized_insert',
        'trg_athlete_owner_match',
        'trg_apply_parental_consent'
      )
    ON CONFLICT DO NOTHING;

    INSERT INTO public.gridiron_rls_apply_state (applied) VALUES (false);
  END IF;
END $$;

DO $$
DECLARE
  scouting_columns text[] := ARRAY[
    'athlete_id',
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
    RAISE NOTICE 'athlete_profiles absent on this schema; column split deferred';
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
    RAISE NOTICE 'athlete_profiles has no known scouting columns; select stays revoked';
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
    RAISE NOTICE 'athlete_profiles absent on this schema; academic function deferred';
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
    RAISE NOTICE 'athlete_profiles academic columns absent on this schema; owner academic function deferred';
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
    RAISE NOTICE 'athlete_profiles absent on this schema; COPPA update guard deferred';
    RETURN;
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'athlete_profiles'
      AND column_name = 'contact_authorized'
  ) THEN
    RAISE EXCEPTION 'contact_authorized absent on athlete_profiles; COPPA update guard cannot fail open';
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
         AND current_user IS DISTINCT FROM (
           SELECT pg_get_userbyid(relowner)
           FROM pg_class
           WHERE oid = 'public.athlete_profiles'::regclass
         )
         AND current_user NOT IN ('postgres', 'service_role', 'supabase_admin') THEN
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
    RAISE NOTICE 'program_directory absent on this schema; directory RLS deferred';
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
    RAISE NOTICE 'coaching_staff absent on this schema; staff RLS deferred';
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
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'coaching_staff' AND column_name = 'is_active'
  ) THEN
    EXECUTE $pol$
      CREATE POLICY coaching_staff_public_read
        ON public.coaching_staff
        FOR SELECT
        TO anon, authenticated
        USING (is_active = true)
    $pol$;
  ELSE
    RAISE NOTICE 'coaching_staff.is_active absent on this schema; staff read policy deferred';
  END IF;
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
    RAISE NOTICE 'college_coaches absent on this schema; contact column split deferred';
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
  IF to_regclass('public.athlete_profiles') IS NOT NULL THEN
    EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.athlete_profiles FROM PUBLIC, anon, authenticated';
  END IF;
  IF to_regclass('public.program_directory') IS NOT NULL THEN
    EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.program_directory FROM PUBLIC, anon, authenticated';
  END IF;
  IF to_regclass('public.coaching_staff') IS NOT NULL THEN
    EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.coaching_staff FROM PUBLIC, anon, authenticated';
  END IF;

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
  IF to_regprocedure('public.fn_guard_contact_authorized()') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.fn_guard_contact_authorized() FROM PUBLIC, anon, authenticated';
  END IF;
  EXECUTE 'REVOKE ALL ON FUNCTION public.fn_guard_contact_authorized_insert() FROM PUBLIC, anon, authenticated';
  IF to_regclass('public.athlete_profiles') IS NOT NULL AND EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'athlete_profiles' AND column_name = 'contact_authorized'
  ) THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_guard_contact_authorized_insert ON public.athlete_profiles';
    EXECUTE $trg$
      CREATE TRIGGER trg_guard_contact_authorized_insert
        BEFORE INSERT ON public.athlete_profiles
        FOR EACH ROW
        EXECUTE FUNCTION public.fn_guard_contact_authorized_insert()
    $trg$;
  ELSE
    RAISE NOTICE 'contact_authorized absent on this schema; insert guard deferred';
  END IF;
END $$;

DO $$
DECLARE
  public_columns text[] := ARRAY[
    'id',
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
    RAISE NOTICE 'users absent on this schema; PII and role lock deferred';
    RETURN;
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
    RAISE NOTICE 'users has no public name columns; select stays revoked';
    RETURN;
  END IF;

  SELECT string_agg(format('%I', column_name), ', ')
    INTO grant_list
  FROM unnest(present) AS column_name;
  EXECUTE format('GRANT SELECT (%s) ON TABLE public.users TO authenticated', grant_list);
  SELECT coalesce(array_agg(column_name ORDER BY column_name), ARRAY[]::text[])
    INTO present
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'users'
    AND column_name = ANY (ARRAY['first_name', 'last_name', 'phone']);
  IF array_length(present, 1) IS NOT NULL THEN
    SELECT string_agg(format('%I', column_name), ', ')
      INTO grant_list
    FROM unnest(present) AS column_name;
    EXECUTE format('GRANT UPDATE (%s) ON TABLE public.users TO authenticated', grant_list);
  END IF;

  EXECUTE 'DROP POLICY IF EXISTS "Users can view public user profiles" ON public.users';
  EXECUTE 'DROP POLICY IF EXISTS users_select_authenticated ON public.users';
  EXECUTE $pol$
    CREATE POLICY users_select_authenticated
      ON public.users
      FOR SELECT
      TO authenticated
      USING (id = auth.uid())
  $pol$;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'athlete_profiles' AND column_name = 'user_id'
  ) THEN
    EXECUTE 'DROP POLICY IF EXISTS users_select_authenticated ON public.users';
    EXECUTE $pol$
      CREATE POLICY users_select_authenticated
        ON public.users
        FOR SELECT
        TO authenticated
        USING (
          id = auth.uid()
          OR EXISTS (
            SELECT 1 FROM public.athlete_profiles p
            WHERE p.user_id = users.id
          )
        )
    $pol$;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'guardian_id'
  ) THEN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION public.users_own_authorization()
      RETURNS TABLE (role text, guardian_id uuid)
      LANGUAGE sql
      SECURITY DEFINER
      SET search_path = public, pg_temp
      AS $body$
        SELECT u.role, u.guardian_id
        FROM public.users u
        WHERE u.id = auth.uid()
      $body$
    $fn$;
  ELSE
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION public.users_own_authorization()
      RETURNS TABLE (role text, guardian_id uuid)
      LANGUAGE sql
      SECURITY DEFINER
      SET search_path = public, pg_temp
      AS $body$
        SELECT u.role, NULL::uuid
        FROM public.users u
        WHERE u.id = auth.uid()
      $body$
    $fn$;
  END IF;
  EXECUTE 'REVOKE ALL ON FUNCTION public.users_own_authorization() FROM PUBLIC, anon';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.users_own_authorization() TO authenticated';

  IF (
    SELECT count(*) FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'users'
      AND column_name IN ('email', 'phone', 'date_of_birth')
  ) = 3 THEN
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
  ELSE
    RAISE NOTICE 'users contact columns absent on this schema; own-contact function deferred';
  END IF;
END $$;

DO $$
DECLARE
  col text;
  target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['athlete_profiles', 'college_coaches', 'program_directory', 'coaching_staff', 'users']
  LOOP
    IF to_regclass('public.' || target) IS NULL THEN
      RAISE NOTICE '% absent on this schema; column write revoke deferred', target;
      CONTINUE;
    END IF;
    FOR col IN
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = target
    LOOP
      EXECUTE format('REVOKE INSERT (%I) ON TABLE public.%I FROM PUBLIC, anon, authenticated', col, target);
      EXECUTE format('REVOKE UPDATE (%I) ON TABLE public.%I FROM PUBLIC, anon, authenticated', col, target);
      EXECUTE format('REVOKE REFERENCES (%I) ON TABLE public.%I FROM PUBLIC, anon, authenticated', col, target);
    END LOOP;
  END LOOP;
END $$;

DO $$
BEGIN
  IF to_regclass('public.athlete_profiles') IS NULL THEN
    RETURN;
  END IF;
  EXECUTE $fn$
    CREATE OR REPLACE FUNCTION public.athlete_assert_self(target text)
    RETURNS void
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $body$
    DECLARE
      owned boolean := false;
    BEGIN
      IF auth.uid() IS NULL OR target IS NULL OR target = '' THEN
        RAISE EXCEPTION 'athlete self check requires the athlete session' USING ERRCODE = '42501';
      END IF;
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'athlete_profiles' AND column_name = 'user_id'
      ) THEN
        SELECT EXISTS (
          SELECT 1 FROM public.athlete_profiles WHERE user_id = auth.uid() AND user_id::text = target
        ) INTO owned;
      ELSIF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'athlete_profiles' AND column_name = 'athlete_id'
      ) THEN
        SELECT EXISTS (
          SELECT 1 FROM public.athlete_profiles
          WHERE athlete_id = target AND athlete_id = auth.uid()::text
        ) INTO owned;
      END IF;
      IF NOT owned THEN
        RAISE EXCEPTION 'athlete_id does not match the authenticated user' USING ERRCODE = '42501';
      END IF;
    END;
    $body$
  $fn$;
  EXECUTE 'REVOKE ALL ON FUNCTION public.athlete_assert_self(text) FROM PUBLIC, anon';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.athlete_assert_self(text) TO authenticated';
  EXECUTE $fn$
    CREATE OR REPLACE FUNCTION public.athlete_self_update_allowed(target text)
    RETURNS boolean
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $body$
    BEGIN
      PERFORM public.athlete_assert_self(target);
      RETURN true;
    END;
    $body$
  $fn$;
  EXECUTE 'REVOKE ALL ON FUNCTION public.athlete_self_update_allowed(text) FROM PUBLIC, anon';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.athlete_self_update_allowed(text) TO authenticated';
END $$;

DO $$
DECLARE
  writable text[] := ARRAY[
    'first_name', 'last_name', 'grad_year', 'grad_class', 'primary_position',
    'secondary_position', 'state', 'city_state', 'high_school'
  ];
  present text[];
  grant_list text;
  owner_predicate text;
BEGIN
  IF to_regclass('public.athlete_profiles') IS NULL THEN
    RAISE NOTICE 'athlete_profiles absent on this schema; self-update deferred';
    RETURN;
  END IF;

  SELECT coalesce(array_agg(column_name ORDER BY column_name), ARRAY[]::text[])
    INTO present
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'athlete_profiles'
    AND column_name = ANY (writable);

  IF array_length(present, 1) IS NOT NULL THEN
    SELECT string_agg(format('%I', column_name), ', ')
      INTO grant_list
    FROM unnest(present) AS column_name;
    EXECUTE format('GRANT UPDATE (%s) ON TABLE public.athlete_profiles TO authenticated', grant_list);
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'athlete_profiles' AND column_name = 'user_id'
  ) THEN
    EXECUTE 'GRANT SELECT (user_id) ON TABLE public.athlete_profiles TO authenticated';
    owner_predicate := 'user_id = auth.uid()';
  ELSIF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'athlete_profiles' AND column_name = 'athlete_id'
  ) THEN
    owner_predicate := 'public.athlete_self_update_allowed(athlete_id)';
  ELSE
    RAISE EXCEPTION 'athlete_profiles has no owner key; self-update cannot fail open';
  END IF;

  EXECUTE 'DROP POLICY IF EXISTS athlete_profiles_self_update ON public.athlete_profiles';
  EXECUTE format(
    'CREATE POLICY athlete_profiles_self_update ON public.athlete_profiles FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)',
    owner_predicate,
    owner_predicate
  );
END $$;

DO $$
BEGIN
  IF to_regclass('public.parental_consents') IS NULL
     AND to_regprocedure('public.fn_apply_parental_consent_authorization()') IS NULL THEN
    RAISE NOTICE 'parental consent apply function absent; consent flag deferred';
  ELSE
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION public.fn_apply_parental_consent_authorization()
      RETURNS TRIGGER
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = public, pg_temp
      AS $body$
      DECLARE
        matched_rows integer := 0;
        flipped integer := 0;
        predicate text := 'FALSE';
      BEGIN
        PERFORM set_config('gridiron.consent_write', 'on', true);
        -- Dual-key COPPA: athlete_id and user_id on the same row may both match.
        -- Require exactly one distinct profile row, not exactly one key column.
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'athlete_profiles' AND column_name = 'athlete_id'
        ) THEN
          predicate := predicate || ' OR p.athlete_id::text = $1';
        END IF;
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'athlete_profiles' AND column_name = 'user_id'
        ) THEN
          predicate := predicate || ' OR p.user_id::text = $1';
        END IF;
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'athlete_profiles' AND column_name = 'id'
        ) THEN
          predicate := predicate || ' OR p.id::text = $1';
        END IF;
        EXECUTE 'SELECT count(*) FROM public.athlete_profiles p WHERE ' || predicate
          INTO matched_rows USING NEW.athlete_id;
        IF matched_rows <> 1 THEN
          RAISE EXCEPTION 'parental consent flip matched % athlete profiles', matched_rows;
        END IF;
        EXECUTE 'UPDATE public.athlete_profiles p SET contact_authorized = TRUE WHERE ' || predicate
          USING NEW.athlete_id;
        GET DIAGNOSTICS flipped = ROW_COUNT;
        IF flipped <> 1 THEN
          RAISE EXCEPTION 'parental consent flip matched % athlete profiles', flipped;
        END IF;
        RETURN NEW;
      END;
      $body$
    $fn$;
    IF to_regclass('public.parental_consents') IS NOT NULL THEN
      EXECUTE 'DROP TRIGGER IF EXISTS trg_apply_parental_consent ON public.parental_consents';
      EXECUTE $trg$
        CREATE TRIGGER trg_apply_parental_consent
          AFTER INSERT ON public.parental_consents
          FOR EACH ROW
          EXECUTE FUNCTION public.fn_apply_parental_consent_authorization()
      $trg$;
    END IF;
  END IF;

  EXECUTE $fn$
    CREATE OR REPLACE FUNCTION public.fn_revoke_contact_authorization(target_athlete text)
    RETURNS void
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $body$
    DECLARE
      matched_rows integer := 0;
      flipped integer := 0;
      predicate text := 'FALSE';
    BEGIN
      IF auth.uid() IS NULL OR target_athlete IS DISTINCT FROM auth.uid()::text THEN
        RAISE EXCEPTION 'contact authorization revoke requires the athlete session'
          USING ERRCODE = '42501';
      END IF;
      PERFORM set_config('gridiron.consent_write', 'on', true);
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'athlete_profiles' AND column_name = 'athlete_id'
      ) THEN
        predicate := predicate || ' OR p.athlete_id::text = $1';
      END IF;
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'athlete_profiles' AND column_name = 'user_id'
      ) THEN
        predicate := predicate || ' OR p.user_id::text = $1';
      END IF;
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'athlete_profiles' AND column_name = 'id'
      ) THEN
        predicate := predicate || ' OR p.id::text = $1';
      END IF;
      EXECUTE 'SELECT count(*) FROM public.athlete_profiles p WHERE ' || predicate
        INTO matched_rows USING target_athlete;
      IF matched_rows <> 1 THEN
        RAISE EXCEPTION 'contact authorization revoke matched % athlete profiles', matched_rows;
      END IF;
      EXECUTE 'UPDATE public.athlete_profiles p SET contact_authorized = FALSE WHERE ' || predicate
        USING target_athlete;
      GET DIAGNOSTICS flipped = ROW_COUNT;
      IF flipped <> 1 THEN
        RAISE EXCEPTION 'contact authorization revoke matched no athlete profile';
      END IF;
    END;
    $body$
  $fn$;
  EXECUTE 'REVOKE ALL ON FUNCTION public.fn_revoke_contact_authorization(text) FROM PUBLIC, anon';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.fn_revoke_contact_authorization(text) TO authenticated';
END $$;

DO $$
DECLARE
  present text[];
  grant_list text;
BEGIN
  IF to_regclass('public.users') IS NULL THEN
    RAISE NOTICE 'users absent on this schema; self-update deferred';
    RETURN;
  END IF;

  SELECT coalesce(array_agg(column_name ORDER BY column_name), ARRAY[]::text[])
    INTO present
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'users'
    AND column_name = ANY (ARRAY['first_name', 'last_name', 'phone']);

  IF array_length(present, 1) IS NOT NULL THEN
    SELECT string_agg(format('%I', column_name), ', ')
      INTO grant_list
    FROM unnest(present) AS column_name;
    EXECUTE format('GRANT UPDATE (%s) ON TABLE public.users TO authenticated', grant_list);
  END IF;

  EXECUTE 'DROP POLICY IF EXISTS users_self_update ON public.users';
  EXECUTE $pol$
    CREATE POLICY users_self_update
      ON public.users
      FOR UPDATE
      TO authenticated
      USING (id = auth.uid())
      WITH CHECK (id = auth.uid())
  $pol$;
END $$;

DO $$
DECLARE
  stray record;
BEGIN
  FOR stray IN
    SELECT p.tablename, p.policyname, p.cmd, p.permissive
    FROM pg_policies p
    WHERE p.schemaname = 'public'
      AND p.tablename IN ('athlete_profiles', 'college_coaches', 'program_directory', 'coaching_staff', 'users')
      AND p.permissive = 'PERMISSIVE'
      AND NOT EXISTS (
        SELECT 1
        FROM (
          VALUES
            ('athlete_profiles', 'athlete_profiles_public_read', 'SELECT'),
            ('athlete_profiles', 'athlete_profiles_self_update', 'UPDATE'),
            ('college_coaches', 'college_coaches_public_read', 'SELECT'),
            ('program_directory', 'program_directory_public_read', 'SELECT'),
            ('coaching_staff', 'coaching_staff_public_read', 'SELECT'),
            ('users', 'users_select_authenticated', 'SELECT'),
            ('users', 'users_self_update', 'UPDATE')
        ) AS allowed(tablename, policyname, cmd)
        WHERE allowed.tablename = p.tablename
          AND allowed.policyname = p.policyname
          AND allowed.cmd = p.cmd
      )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', stray.policyname, stray.tablename);
  END LOOP;

  IF EXISTS (
    SELECT 1
    FROM pg_policies p
    WHERE p.schemaname = 'public'
      AND p.tablename IN ('athlete_profiles', 'college_coaches', 'program_directory', 'coaching_staff', 'users')
      AND p.permissive = 'PERMISSIVE'
      AND NOT EXISTS (
        SELECT 1
        FROM (
          VALUES
            ('athlete_profiles', 'athlete_profiles_public_read', 'SELECT'),
            ('athlete_profiles', 'athlete_profiles_self_update', 'UPDATE'),
            ('college_coaches', 'college_coaches_public_read', 'SELECT'),
            ('program_directory', 'program_directory_public_read', 'SELECT'),
            ('coaching_staff', 'coaching_staff_public_read', 'SELECT'),
            ('users', 'users_select_authenticated', 'SELECT'),
            ('users', 'users_self_update', 'UPDATE')
        ) AS allowed(tablename, policyname, cmd)
        WHERE allowed.tablename = p.tablename
          AND allowed.policyname = p.policyname
          AND allowed.cmd = p.cmd
      )
  ) THEN
    RAISE EXCEPTION 'stray permissive policy remains after RLS hardening';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.gridiron_rewrite_users_role_expr(expr text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  rewritten text := expr;
  alias_name text;
  alias_match text[];
  iterations integer := 0;
  before_replace text;
BEGIN
  IF rewritten IS NULL THEN
    RETURN NULL;
  END IF;

  IF rewritten ~* 'FROM[[:space:]]+(ONLY[[:space:]]+)?(public\.)?users[[:space:]]*,'
     OR rewritten ~* ',[[:space:]]*(ONLY[[:space:]]+)?(public\.)?users([^a-z0-9_]|$)'
     OR rewritten ~* 'FROM[[:space:]]+(ONLY[[:space:]]+)?("[Uu][Ss][Ee][Rr][Ss]")[[:space:]]*,'
     OR rewritten ~* ',[[:space:]]*(ONLY[[:space:]]+)?("[Uu][Ss][Ee][Rr][Ss]")([^a-z0-9_]|$)' THEN
    RAISE EXCEPTION 'users rewrite refused a comma-join users reference';
  END IF;
  -- Other-schema users is not in scope; abort rather than leave applied=true.
  IF regexp_replace(rewritten, '(FROM|JOIN)[[:space:]]+(ONLY[[:space:]]+)?public\.users\M', '\1 X', 'gi')
       ~* '(FROM|JOIN)[[:space:]]+(ONLY[[:space:]]+)?[a-z_][a-z0-9_]*\.users\M'
     OR regexp_replace(rewritten, 'public\.users\.role', '', 'gi') ~* '[a-z_][a-z0-9_]*\.users\.role'
     OR regexp_replace(rewritten, 'public\."[Uu][Ss][Ee][Rr][Ss]"\.role', '', 'gi') ~* '[a-z_][a-z0-9_]*\."[Uu][Ss][Ee][Rr][Ss]"\.role' THEN
    RAISE EXCEPTION 'users rewrite refused a non-public schema users.role reference';
  END IF;

  LOOP
    iterations := iterations + 1;
    IF iterations > 32 THEN
      RAISE EXCEPTION 'users rewrite aborted after % alias iterations', iterations;
    END IF;
    alias_match := regexp_match(
      rewritten,
      '(?:FROM|JOIN)[[:space:]]+(?:ONLY[[:space:]]+)?(?:(?:public\.)?users|"[Uu][Ss][Ee][Rr][Ss]")\M[[:space:]]+(?:AS[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)',
      'i'
    );
    EXIT WHEN alias_match IS NULL;
    alias_name := alias_match[1];
    IF lower(alias_name) = ANY (ARRAY[
      'where', 'join', 'on', 'left', 'right', 'inner', 'outer', 'full', 'cross',
      'group', 'order', 'limit', 'using', 'set', 'returning', 'and', 'or', 'as'
    ]) THEN
      -- Unaliased `FROM users WHERE` — leave for the unaliased rewrite below.
      EXIT;
    END IF;
    before_replace := rewritten;
    rewritten := regexp_replace(
      rewritten,
      'FROM[[:space:]]+(?:ONLY[[:space:]]+)?(?:(?:public\.)?users|"[Uu][Ss][Ee][Rr][Ss]")\M[[:space:]]+(?:AS[[:space:]]+)?' || alias_name || '\M',
      'FROM public.users_own_authorization() caller',
      'gi'
    );
    rewritten := regexp_replace(
      rewritten,
      'JOIN[[:space:]]+(?:ONLY[[:space:]]+)?(?:(?:public\.)?users|"[Uu][Ss][Ee][Rr][Ss]")\M[[:space:]]+(?:AS[[:space:]]+)?' || alias_name || '\M',
      'JOIN public.users_own_authorization() caller',
      'gi'
    );
    IF rewritten = before_replace THEN
      RAISE EXCEPTION 'users rewrite made no progress on alias %', alias_name;
    END IF;
    rewritten := regexp_replace(rewritten, '\m' || alias_name || '\.id\M', 'auth.uid()', 'gi');
    rewritten := regexp_replace(rewritten, '\m' || alias_name || '\.role(::[a-zA-Z0-9_]+)?', 'caller.role', 'gi');
    IF rewritten ~ ('\m' || alias_name || '\.') THEN
      RAISE EXCEPTION 'users rewrite left a non-role column on alias %', alias_name;
    END IF;
  END LOOP;

  rewritten := regexp_replace(
    rewritten,
    'FROM[[:space:]]+(?:ONLY[[:space:]]+)?(?:(?:public\.)?users|"[Uu][Ss][Ee][Rr][Ss]")\M(?=[[:space:]]|$|\))',
    'FROM public.users_own_authorization() caller',
    'gi'
  );
  rewritten := regexp_replace(
    rewritten,
    'JOIN[[:space:]]+(?:ONLY[[:space:]]+)?(?:(?:public\.)?users|"[Uu][Ss][Ee][Rr][Ss]")\M(?=[[:space:]]|$|\)|ON)',
    'JOIN public.users_own_authorization() caller',
    'gi'
  );
  rewritten := regexp_replace(rewritten, '\([[:space:]]*(?:public\.)?users(_[0-9]+)?\.id[[:space:]]*=[[:space:]]*auth\.uid\(\)[[:space:]]*\)', 'TRUE', 'gi');
  rewritten := regexp_replace(rewritten, '(?:public\.)?users(_[0-9]+)?\.id[[:space:]]*=[[:space:]]*auth\.uid\(\)', 'TRUE', 'gi');
  rewritten := regexp_replace(rewritten, '\([[:space:]]*(?:public\.)?users(_[0-9]+)?\.role(::[a-zA-Z0-9_]+)?[[:space:]]*\)', 'caller.role', 'gi');
  rewritten := regexp_replace(rewritten, '(?:public\.)?users(_[0-9]+)?\.role(::[a-zA-Z0-9_]+)?', 'caller.role', 'gi');
  rewritten := regexp_replace(rewritten, '"[Uu][Ss][Ee][Rr][Ss]"\.role(::[a-zA-Z0-9_]+)?', 'caller.role', 'gi');
  rewritten := regexp_replace(
    rewritten,
    'caller\.role([[:space:]]*(=|<>|!=)[[:space:]]*\(?)(''[^'']*''::[a-zA-Z_][a-zA-Z0-9_]*)',
    'caller.role\1(\3)::text',
    'gi'
  );
  rewritten := regexp_replace(
    rewritten,
    '''([^'']*)''::user_role',
    '''\1''::text',
    'gi'
  );
  RETURN rewritten;
END;
$$;

REVOKE ALL ON FUNCTION public.gridiron_rewrite_users_role_expr(text) FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  pol record;
  new_qual text;
  new_check text;
  alias_name text;
BEGIN
  IF to_regprocedure('public.users_own_authorization()') IS NULL THEN
    RETURN;
  END IF;
  FOR pol IN
    SELECT schemaname, tablename, policyname, qual, with_check, cmd, roles, permissive
    FROM pg_policies
    WHERE schemaname = 'public'
      AND (
        coalesce(qual, '') ~ 'users(_[0-9]+)?\.role'
        OR coalesce(with_check, '') ~ 'users(_[0-9]+)?\.role'
        OR coalesce(qual, '') ~* 'FROM[[:space:]]+(public\.)?users([^a-z0-9_]|$)'
        OR coalesce(with_check, '') ~* 'FROM[[:space:]]+(public\.)?users([^a-z0-9_]|$)'
        OR coalesce(qual, '') ~ '\.role[[:space:]]*(=|<>|!=|IN|in)'
        OR coalesce(with_check, '') ~ '\.role[[:space:]]*(=|<>|!=|IN|in)'
      )
  LOOP
    IF pol.roles IS NULL
       OR cardinality(pol.roles) = 0
       OR EXISTS (
         SELECT 1 FROM unnest(pol.roles) AS role_name
         WHERE role_name IN ('public', 'PUBLIC', '-')
       ) THEN
      RAISE EXCEPTION 'rewritten users.role policy % on % is TO PUBLIC and cannot execute users_own_authorization', pol.policyname, pol.tablename;
    END IF;
    new_qual := public.gridiron_rewrite_users_role_expr(pol.qual);
    new_check := public.gridiron_rewrite_users_role_expr(pol.with_check);
    -- Leftover gate: any unrewritten users/alias/quoted .role aborts. applied stays false.
    IF coalesce(new_qual, '') ~ 'users(_[0-9]+)?\.role([^a-z0-9_]|$)'
       OR coalesce(new_check, '') ~ 'users(_[0-9]+)?\.role([^a-z0-9_]|$)'
       OR coalesce(new_qual, '') ~* '"[Uu][Ss][Ee][Rr][Ss]"\.role'
       OR coalesce(new_check, '') ~* '"[Uu][Ss][Ee][Rr][Ss]"\.role'
       OR coalesce(new_qual, '') ~* 'FROM[[:space:]]+(ONLY[[:space:]]+)?((public\.)?users|"[Uu][Ss][Ee][Rr][Ss]")\M'
       OR coalesce(new_check, '') ~* 'FROM[[:space:]]+(ONLY[[:space:]]+)?((public\.)?users|"[Uu][Ss][Ee][Rr][Ss]")\M'
       OR coalesce(new_qual, '') ~* 'JOIN[[:space:]]+(ONLY[[:space:]]+)?((public\.)?users|"[Uu][Ss][Ee][Rr][Ss]")\M'
       OR coalesce(new_check, '') ~* 'JOIN[[:space:]]+(ONLY[[:space:]]+)?((public\.)?users|"[Uu][Ss][Ee][Rr][Ss]")\M'
       OR regexp_replace(
            regexp_replace(
              regexp_replace(coalesce(new_qual, ''), 'caller\.role', '', 'g'),
              'auth\.role(\(\))?',
              '',
              'g'
            ),
            'role_tier',
            '',
            'gi'
          ) ~* '([a-z_][a-z0-9_]*|"[^"]+")\.role([^a-z0-9_]|$)'
       OR regexp_replace(
            regexp_replace(
              regexp_replace(coalesce(new_check, ''), 'caller\.role', '', 'g'),
              'auth\.role(\(\))?',
              '',
              'g'
            ),
            'role_tier',
            '',
            'gi'
          ) ~* '([a-z_][a-z0-9_]*|"[^"]+")\.role([^a-z0-9_]|$)' THEN
      RAISE EXCEPTION 'users.role rewrite left a users reference on policy %', pol.policyname;
    END IF;
    IF pol.roles IS NOT NULL THEN
      FOR alias_name IN SELECT unnest(pol.roles)
      LOOP
        IF alias_name NOT IN ('public', 'PUBLIC', '-', 'authenticated') THEN
          EXECUTE format('GRANT EXECUTE ON FUNCTION public.users_own_authorization() TO %I', alias_name);
        END IF;
      END LOOP;
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, pol.tablename);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I AS %s FOR %s TO %s%s%s',
      pol.policyname,
      pol.tablename,
      CASE WHEN pol.permissive = 'RESTRICTIVE' THEN 'RESTRICTIVE' ELSE 'PERMISSIVE' END,
      pol.cmd,
      CASE
        WHEN pol.roles IS NULL OR cardinality(pol.roles) = 0 THEN 'PUBLIC'
        ELSE (
          SELECT string_agg(
            CASE WHEN role_name IN ('public', 'PUBLIC', '-') THEN 'PUBLIC' ELSE quote_ident(role_name) END,
            ', '
          )
          FROM unnest(pol.roles) AS role_name
        )
      END,
      CASE WHEN new_qual IS NULL THEN '' ELSE ' USING (' || new_qual || ')' END,
      CASE WHEN new_check IS NULL THEN '' ELSE ' WITH CHECK (' || new_check || ')' END
    );
  END LOOP;
END $$;

DO $$
BEGIN
  IF to_regclass('public.athlete_profiles') IS NULL THEN
    RETURN;
  END IF;
  EXECUTE $fn$
    CREATE OR REPLACE FUNCTION public.athlete_assert_self(target text)
    RETURNS void
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $body$
    DECLARE
      owned boolean := false;
    BEGIN
      IF auth.uid() IS NULL OR target IS NULL OR target = '' THEN
        RAISE EXCEPTION 'athlete self check requires the athlete session' USING ERRCODE = '42501';
      END IF;
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'athlete_profiles' AND column_name = 'user_id'
      ) THEN
        SELECT EXISTS (
          SELECT 1 FROM public.athlete_profiles WHERE user_id = auth.uid() AND user_id::text = target
        ) INTO owned;
      ELSIF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'athlete_profiles' AND column_name = 'athlete_id'
      ) THEN
        SELECT EXISTS (
          SELECT 1 FROM public.athlete_profiles
          WHERE athlete_id = target AND athlete_id = auth.uid()::text
        ) INTO owned;
      END IF;
      IF NOT owned THEN
        RAISE EXCEPTION 'athlete_id does not match the authenticated user' USING ERRCODE = '42501';
      END IF;
    END;
    $body$
  $fn$;
  EXECUTE 'REVOKE ALL ON FUNCTION public.athlete_assert_self(text) FROM PUBLIC, anon';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.athlete_assert_self(text) TO authenticated';
  EXECUTE $fn$
    CREATE OR REPLACE FUNCTION public.athlete_self_update_allowed(target text)
    RETURNS boolean
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $body$
    BEGIN
      PERFORM public.athlete_assert_self(target);
      RETURN true;
    END;
    $body$
  $fn$;
  EXECUTE 'REVOKE ALL ON FUNCTION public.athlete_self_update_allowed(text) FROM PUBLIC, anon';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.athlete_self_update_allowed(text) TO authenticated';
END $$;

DO $$
BEGIN
  IF to_regclass('public.users') IS NOT NULL
     AND to_regprocedure('public.users_own_authorization()') IS NULL THEN
    RAISE EXCEPTION 'users_own_authorization missing; apply marker left incomplete';
  END IF;
  IF to_regclass('public.users') IS NOT NULL
     AND to_regprocedure('public.gridiron_rewrite_users_role_expr(text)') IS NULL THEN
    RAISE EXCEPTION 'users.role rewrite function missing; apply marker left incomplete';
  END IF;
  IF to_regclass('public.athlete_profiles') IS NOT NULL
     AND to_regprocedure('public.athlete_assert_self(text)') IS NULL THEN
    RAISE EXCEPTION 'athlete_assert_self missing; apply marker left incomplete';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'athlete_profiles' AND column_name = 'contact_authorized'
  ) AND NOT EXISTS (
    SELECT 1 FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'athlete_profiles' AND t.tgname = 'trg_guard_contact_authorized' AND NOT t.tgisinternal
  ) THEN
    RAISE EXCEPTION 'contact authorization guard missing; apply marker left incomplete';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND (
        coalesce(qual, '') ~ 'users(_[0-9]+)?\.role([^a-z0-9_]|$)'
        OR coalesce(with_check, '') ~ 'users(_[0-9]+)?\.role([^a-z0-9_]|$)'
        OR coalesce(qual, '') ~* '"[Uu][Ss][Ee][Rr][Ss]"\.role'
        OR coalesce(with_check, '') ~* '"[Uu][Ss][Ee][Rr][Ss]"\.role'
        OR coalesce(qual, '') ~* 'FROM[[:space:]]+(ONLY[[:space:]]+)?((public\.)?users|"[Uu][Ss][Ee][Rr][Ss]")\M'
        OR coalesce(with_check, '') ~* 'FROM[[:space:]]+(ONLY[[:space:]]+)?((public\.)?users|"[Uu][Ss][Ee][Rr][Ss]")\M'
        OR coalesce(qual, '') ~* 'JOIN[[:space:]]+(ONLY[[:space:]]+)?((public\.)?users|"[Uu][Ss][Ee][Rr][Ss]")\M'
        OR coalesce(with_check, '') ~* 'JOIN[[:space:]]+(ONLY[[:space:]]+)?((public\.)?users|"[Uu][Ss][Ee][Rr][Ss]")\M'
        OR regexp_replace(
             regexp_replace(
               regexp_replace(coalesce(qual, ''), 'caller\.role', '', 'g'),
               'auth\.role(\(\))?',
               '',
               'g'
             ),
             'role_tier',
             '',
             'gi'
           ) ~* '([a-z_][a-z0-9_]*|"[^"]+")\.role([^a-z0-9_]|$)'
        OR regexp_replace(
             regexp_replace(
               regexp_replace(coalesce(with_check, ''), 'caller\.role', '', 'g'),
               'auth\.role(\(\))?',
               '',
               'g'
             ),
             'role_tier',
             '',
             'gi'
           ) ~* '([a-z_][a-z0-9_]*|"[^"]+")\.role([^a-z0-9_]|$)'
      )
  ) THEN
    RAISE EXCEPTION 'users.role policy was not rewritten; apply marker left incomplete';
  END IF;
  IF to_regclass('public.parental_consents') IS NOT NULL THEN
    IF to_regprocedure('public.fn_apply_parental_consent_authorization()') IS NULL THEN
      RAISE EXCEPTION 'parental consent apply function missing; apply marker left incomplete';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname = 'parental_consents'
        AND t.tgname = 'trg_apply_parental_consent'
        AND NOT t.tgisinternal
    ) THEN
      RAISE EXCEPTION 'parental consent apply trigger missing; apply marker left incomplete';
    END IF;
  END IF;
  UPDATE public.gridiron_rls_apply_state SET applied = true;
END $$;

COMMIT;

-- Rollback notes (operator only, after a completed apply; do not apply this migration live from the PR):
-- Merging does not apply. The next `supabase db push` does.
-- Run supabase/rollbacks/20261215010000_athlete_column_split_and_ingest_rls.rollback.sql
-- only after an operator decides to reverse a completed apply. That file restores the
-- privilege and policy snapshot captured before the first apply. It does not invent table SELECT.
-- This file does not drop relations and does not delete rows.
