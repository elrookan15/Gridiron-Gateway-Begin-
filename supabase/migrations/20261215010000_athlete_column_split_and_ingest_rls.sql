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
    grantee text NOT NULL,
    table_name text NOT NULL,
    privilege_type text NOT NULL,
    column_name text NOT NULL DEFAULT '',
    PRIMARY KEY (grantee, table_name, privilege_type, column_name)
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
  ALTER TABLE public.gridiron_rls_privilege_snapshot ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.gridiron_rls_policy_snapshot ENABLE ROW LEVEL SECURITY;

  IF EXISTS (SELECT 1 FROM public.gridiron_rls_privilege_snapshot)
     AND to_regclass('public.athlete_profiles') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_policies
       WHERE schemaname = 'public'
         AND tablename = 'athlete_profiles'
         AND policyname = 'athlete_profiles_self_update'
     ) THEN
    RAISE EXCEPTION 'stale RLS snapshot remains after an incomplete rollback; re-apply refused';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.gridiron_rls_privilege_snapshot) THEN
    INSERT INTO public.gridiron_rls_privilege_snapshot (grantee, table_name, privilege_type, column_name)
    SELECT grantee, table_name, privilege_type, ''
    FROM information_schema.table_privileges
    WHERE table_schema = 'public'
      AND table_name IN ('athlete_profiles', 'college_coaches', 'program_directory', 'coaching_staff', 'users')
      AND grantee IN ('anon', 'authenticated', 'PUBLIC');

    INSERT INTO public.gridiron_rls_privilege_snapshot (grantee, table_name, privilege_type, column_name)
    SELECT grantee, table_name, privilege_type, column_name
    FROM information_schema.column_privileges
    WHERE table_schema = 'public'
      AND table_name IN ('athlete_profiles', 'college_coaches', 'program_directory', 'coaching_staff', 'users')
      AND grantee IN ('anon', 'authenticated', 'PUBLIC')
    ON CONFLICT DO NOTHING;

    INSERT INTO public.gridiron_rls_policy_snapshot (tablename, policyname, permissive, roles, cmd, qual, with_check)
    SELECT tablename, policyname, permissive, roles, cmd, qual, with_check
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('athlete_profiles', 'college_coaches', 'program_directory', 'coaching_staff', 'users');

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
       <> (
         SELECT count(*) FROM pg_policies
         WHERE schemaname = 'public'
           AND tablename IN ('athlete_profiles', 'college_coaches', 'program_directory', 'coaching_staff', 'users')
       ) THEN
      RAISE EXCEPTION 'policy snapshot does not match live policies';
    END IF;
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
    owner_predicate := 'athlete_id = auth.uid()::text';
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
  IF to_regprocedure('public.fn_apply_parental_consent_authorization()') IS NULL THEN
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
        has_id boolean;
        has_user_id boolean;
        has_athlete_pk boolean;
      BEGIN
        PERFORM set_config('gridiron.consent_write', 'on', true);
        SELECT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'athlete_profiles' AND column_name = 'id'
        ) INTO has_id;
        SELECT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'athlete_profiles' AND column_name = 'user_id'
        ) INTO has_user_id;
        SELECT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'athlete_profiles' AND column_name = 'athlete_id'
        ) INTO has_athlete_pk;
        IF has_id THEN
          UPDATE public.athlete_profiles SET contact_authorized = TRUE WHERE id::text = NEW.athlete_id;
        END IF;
        IF has_user_id THEN
          UPDATE public.athlete_profiles SET contact_authorized = TRUE WHERE user_id::text = NEW.athlete_id;
        END IF;
        IF has_athlete_pk THEN
          UPDATE public.athlete_profiles SET contact_authorized = TRUE WHERE athlete_id::text = NEW.athlete_id;
        END IF;
        RETURN NEW;
      END;
      $body$
    $fn$;
  END IF;

  EXECUTE $fn$
    CREATE OR REPLACE FUNCTION public.fn_revoke_contact_authorization(target_athlete text)
    RETURNS void
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $body$
    BEGIN
      IF auth.uid() IS NULL OR target_athlete IS DISTINCT FROM auth.uid()::text THEN
        RAISE EXCEPTION 'contact authorization revoke requires the athlete session'
          USING ERRCODE = '42501';
      END IF;
      PERFORM set_config('gridiron.consent_write', 'on', true);
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'athlete_profiles' AND column_name = 'user_id'
      ) THEN
        UPDATE public.athlete_profiles
        SET contact_authorized = FALSE
        WHERE user_id::text = target_athlete;
      END IF;
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'athlete_profiles' AND column_name = 'athlete_id'
      ) THEN
        UPDATE public.athlete_profiles
        SET contact_authorized = FALSE
        WHERE athlete_id::text = target_athlete;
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

DO $$
DECLARE
  pol record;
  new_qual text;
  new_check text;
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname, qual, with_check, cmd, roles
    FROM pg_policies
    WHERE schemaname = 'public'
      AND (
        coalesce(qual, '') LIKE '%users.role%'
        OR coalesce(with_check, '') LIKE '%users.role%'
      )
  LOOP
    new_qual := pol.qual;
    new_check := pol.with_check;
    IF new_qual IS NOT NULL THEN
      new_qual := replace(new_qual, 'FROM users', 'FROM public.users_own_authorization() caller');
      new_qual := replace(new_qual, 'FROM public.users', 'FROM public.users_own_authorization() caller');
      new_qual := replace(new_qual, 'users.id = auth.uid() AND users.role', 'caller.role');
      new_qual := replace(new_qual, 'users.role', 'caller.role');
    END IF;
    IF new_check IS NOT NULL THEN
      new_check := replace(new_check, 'FROM users', 'FROM public.users_own_authorization() caller');
      new_check := replace(new_check, 'FROM public.users', 'FROM public.users_own_authorization() caller');
      new_check := replace(new_check, 'users.id = auth.uid() AND users.role', 'caller.role');
      new_check := replace(new_check, 'users.role', 'caller.role');
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, pol.tablename);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR %s TO authenticated%s%s',
      pol.policyname,
      pol.tablename,
      pol.cmd,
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
END $$;

-- Rollback notes (operator only, after a completed apply; do not apply this migration live from the PR):
-- Merging does not apply. The next `supabase db push` does.
-- Run supabase/rollbacks/20261215010000_athlete_column_split_and_ingest_rls.rollback.sql
-- only after an operator decides to reverse a completed apply. That file restores the
-- privilege and policy snapshot captured before the first apply. It does not invent table SELECT.
-- This file does not drop relations and does not delete rows.
