-- Executable rollback for 20261215010000_athlete_column_split_and_ingest_rls.sql.
-- Do not run this from the pull request. An operator runs it only to reverse a completed apply.
-- This script does not drop relations and does not delete application rows.
-- It restores the privilege and policy snapshot captured before the first apply.
-- It does not invent table SELECT. A missing snapshot raises and leaves grants unchanged.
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
DROP FUNCTION IF EXISTS public.users_own_authorization();
DROP FUNCTION IF EXISTS public.fn_revoke_contact_authorization(text);

DO $$
DECLARE
  target text;
  col text;
  snap record;
  role_list text;
BEGIN
  IF to_regclass('public.gridiron_rls_privilege_snapshot') IS NULL
     OR to_regclass('public.gridiron_rls_policy_snapshot') IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.gridiron_rls_privilege_snapshot) THEN
    RAISE EXCEPTION 'gridiron RLS privilege snapshot is missing; rollback refused to invent grants';
  END IF;

  FOREACH target IN ARRAY ARRAY['athlete_profiles', 'college_coaches', 'program_directory', 'coaching_staff', 'users']
  LOOP
    IF to_regclass('public.' || target) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', target);
    FOR col IN
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = target
    LOOP
      EXECUTE format('REVOKE SELECT (%I), INSERT (%I), UPDATE (%I), REFERENCES (%I) ON TABLE public.%I FROM PUBLIC, anon, authenticated', col, col, col, col, target);
    END LOOP;

    FOR snap IN
      SELECT DISTINCT policyname
      FROM pg_policies
      WHERE schemaname = 'public' AND tablename = target
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', snap.policyname, target);
    END LOOP;
  END LOOP;

  FOR snap IN
    SELECT grantee, table_name, privilege_type
    FROM public.gridiron_rls_privilege_snapshot
    WHERE column_name = ''
  LOOP
    IF to_regclass('public.' || snap.table_name) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format(
      'GRANT %s ON TABLE public.%I TO %s',
      snap.privilege_type,
      snap.table_name,
      CASE WHEN snap.grantee = 'PUBLIC' THEN 'PUBLIC' ELSE quote_ident(snap.grantee) END
    );
  END LOOP;

  FOR snap IN
    SELECT grantee, table_name, privilege_type, column_name
    FROM public.gridiron_rls_privilege_snapshot
    WHERE column_name <> ''
  LOOP
    IF to_regclass('public.' || snap.table_name) IS NULL THEN
      CONTINUE;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = snap.table_name
        AND column_name = snap.column_name
    ) THEN
      CONTINUE;
    END IF;
    EXECUTE format(
      'GRANT %s (%I) ON TABLE public.%I TO %s',
      snap.privilege_type,
      snap.column_name,
      snap.table_name,
      CASE WHEN snap.grantee = 'PUBLIC' THEN 'PUBLIC' ELSE quote_ident(snap.grantee) END
    );
  END LOOP;

  FOR snap IN
    SELECT tablename, policyname, permissive, roles, cmd, qual, with_check
    FROM public.gridiron_rls_policy_snapshot
  LOOP
    IF to_regclass('public.' || snap.tablename) IS NULL THEN
      CONTINUE;
    END IF;
    SELECT string_agg(quote_ident(role_name), ', ')
      INTO role_list
    FROM unnest(snap.roles) AS role_name;
    IF role_list IS NULL THEN
      role_list := 'PUBLIC';
    END IF;
    EXECUTE format(
      'CREATE POLICY %I ON public.%I AS %s FOR %s TO %s%s%s',
      snap.policyname,
      snap.tablename,
      CASE WHEN snap.permissive = 'RESTRICTIVE' THEN 'RESTRICTIVE' ELSE 'PERMISSIVE' END,
      snap.cmd,
      role_list,
      CASE WHEN snap.qual IS NULL THEN '' ELSE ' USING (' || snap.qual || ')' END,
      CASE WHEN snap.with_check IS NULL THEN '' ELSE ' WITH CHECK (' || snap.with_check || ')' END
    );
  END LOOP;
END $$;
