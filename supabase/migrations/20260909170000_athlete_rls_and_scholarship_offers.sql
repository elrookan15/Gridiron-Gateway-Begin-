-- =============================================================================
-- Gridiron Gateway — athlete_profiles RLS + canonical scholarship_offers
--
-- Fresh production builds (schema.production.sql + migrations) previously had:
--   1. athlete_profiles with RLS DISABLED (no migration enabled it), and
--   2. no scholarship_offers table at all (only the MVP UUID shape in the
--      composite schema.sql, FK'd to schools_mvp_archive / dossier profiles).
-- The pipeline UI + JWT claim use production VARCHAR school ids
-- (app_metadata.school_id, e.g. 'cfbd-251'), and lean athlete ids are VARCHAR,
-- so the canonical offers table FKs the production directory shapes.
-- Idempotent / guarded: existing MVP-shaped offers tables are left untouched.
-- =============================================================================

-- 1. athlete_profiles RLS: directory-style public read (Top 250 / leaderboard
--    read via anon key, same as schools/college_coaches), writes service-role
--    only. contact_authorized UPDATE stays revoked (20260816120000).
DO $$
BEGIN
  IF to_regclass('public.athlete_profiles') IS NULL THEN
    RAISE NOTICE 'athlete_profiles missing; skipping RLS enable';
    RETURN;
  END IF;
  EXECUTE 'ALTER TABLE public.athlete_profiles ENABLE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS "athlete_profiles_public_read" ON public.athlete_profiles';
  EXECUTE $pol$
    CREATE POLICY "athlete_profiles_public_read"
      ON public.athlete_profiles FOR SELECT TO anon, authenticated USING (true)
  $pol$;
  EXECUTE $cmt$
    COMMENT ON POLICY "athlete_profiles_public_read" ON public.athlete_profiles IS
      'Scouting directory publicly readable like schools/coaches; mutations via service role / ingest only.'
  $cmt$;
END $$;

-- 2. scholarship_offers (canonical production shape) when absent.
DO $$
BEGIN
  IF to_regclass('public.scholarship_offers') IS NOT NULL THEN
    RAISE NOTICE 'scholarship_offers already exists; leaving existing shape untouched';
    RETURN;
  END IF;
  IF to_regclass('public.athlete_profiles') IS NULL
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public'
                      AND table_name = 'athlete_profiles'
                      AND column_name = 'athlete_id')
     OR to_regclass('public.schools') IS NULL THEN
    RAISE NOTICE 'lean athlete_profiles/schools missing; skipping scholarship_offers';
    RETURN;
  END IF;

  CREATE TABLE public.scholarship_offers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    athlete_id VARCHAR(100) NOT NULL
      REFERENCES public.athlete_profiles(athlete_id) ON DELETE CASCADE,
    school_id VARCHAR(100) NOT NULL
      REFERENCES public.schools(school_id) ON DELETE CASCADE,
    is_official BOOLEAN DEFAULT FALSE NOT NULL,
    offer_date DATE DEFAULT CURRENT_DATE NOT NULL,
    commitment_status TEXT DEFAULT 'Uncommitted' NOT NULL,
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    UNIQUE (athlete_id, school_id)
  );
  CREATE INDEX idx_scholarship_offers_athlete_id
    ON public.scholarship_offers (athlete_id);
  CREATE INDEX idx_scholarship_offers_school_id
    ON public.scholarship_offers (school_id);
END $$;

-- 3. Offers RLS: coach-scoped by server-set app_metadata.school_id claim
--    (coachSession.ts authorization source); compliance officers read all.
--    Fail-closed: no claim = no rows. Deletes locked client-side.
DO $$
BEGIN
  IF to_regclass('public.scholarship_offers') IS NULL THEN
    RETURN;
  END IF;
  -- Only apply claim-scoped policies to the canonical VARCHAR shape; the MVP
  -- UUID shape keeps whatever policies schema.sql defined.
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public'
                   AND table_name = 'scholarship_offers'
                   AND column_name = 'school_id'
                   AND data_type IN ('text', 'character varying')) THEN
    RETURN;
  END IF;

  EXECUTE 'ALTER TABLE public.scholarship_offers ENABLE ROW LEVEL SECURITY';

  EXECUTE 'DROP POLICY IF EXISTS "offers_select_own_school_or_compliance" ON public.scholarship_offers';
  EXECUTE $pol$
    CREATE POLICY "offers_select_own_school_or_compliance"
      ON public.scholarship_offers FOR SELECT TO authenticated
      USING (
        school_id = (auth.jwt() -> 'app_metadata' ->> 'school_id')
        OR EXISTS (SELECT 1 FROM public.school_staff_roles ssr
                   WHERE ssr.user_id = auth.uid()
                     AND ssr.role_tier = 'COMPLIANCE_OFFICER')
      )
  $pol$;

  EXECUTE 'DROP POLICY IF EXISTS "offers_insert_own_school" ON public.scholarship_offers';
  EXECUTE $pol$
    CREATE POLICY "offers_insert_own_school"
      ON public.scholarship_offers FOR INSERT TO authenticated
      WITH CHECK (school_id = (auth.jwt() -> 'app_metadata' ->> 'school_id'))
  $pol$;

  EXECUTE 'DROP POLICY IF EXISTS "offers_update_own_school" ON public.scholarship_offers';
  EXECUTE $pol$
    CREATE POLICY "offers_update_own_school"
      ON public.scholarship_offers FOR UPDATE TO authenticated
      USING (school_id = (auth.jwt() -> 'app_metadata' ->> 'school_id'))
      WITH CHECK (school_id = (auth.jwt() -> 'app_metadata' ->> 'school_id'))
  $pol$;

  EXECUTE 'DROP POLICY IF EXISTS "offers_lock_client_delete" ON public.scholarship_offers';
  EXECUTE $pol$
    CREATE POLICY "offers_lock_client_delete"
      ON public.scholarship_offers FOR DELETE TO authenticated, anon
      USING (false)
  $pol$;
END $$;
