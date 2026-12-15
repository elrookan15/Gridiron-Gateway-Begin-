-- Executable rollback for 20261215010000_athlete_column_split_and_ingest_rls.sql.
-- Do not run this from the pull request. An operator runs it only to reverse a completed apply.
-- The snapshot check runs before any guard is dropped. The whole script is one transaction.
-- Current policies are dropped before functions they reference. Snapshot policies, grants,
-- pre-existing functions, and pre-existing triggers are restored. Functions and triggers that
-- did not exist before the apply are dropped only after those restores.
-- It does not invent table SELECT. A missing snapshot raises and leaves grants unchanged.

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.gridiron_rls_privilege_snapshot') IS NULL
     OR to_regclass('public.gridiron_rls_policy_snapshot') IS NULL THEN
    RAISE EXCEPTION 'gridiron RLS privilege snapshot is missing; rollback refused to invent grants';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.gridiron_rls_policy_snapshot)
     AND NOT EXISTS (SELECT 1 FROM public.gridiron_rls_privilege_snapshot) THEN
    RAISE EXCEPTION 'gridiron RLS privilege snapshot is missing; rollback refused to invent grants';
  END IF;
  -- Empty privilege snapshot is a valid zero-grant inverse: REVOKE ALL then restore
  -- nothing returns hardened tables to the pre-apply empty grant set. Abort only when
  -- both privilege and policy inventories are missing (handled above).
  -- Empty policy snapshot is valid for lean schemas that had no pre-apply policies.
  -- Schema-wide wipe is avoided by dropping only hardened-table policies and snapshotted names.
END $$;

DO $$
DECLARE
  target text;
  col text;
  snap record;
  pol record;
  role_list text;
  role_name text;
  fn text;
BEGIN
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
  END LOOP;

  -- Drop only hardened-table policies and snapshotted policy names — not every policy on every table.
  FOREACH target IN ARRAY ARRAY['athlete_profiles', 'college_coaches', 'program_directory', 'coaching_staff', 'users']
  LOOP
    IF to_regclass('public.' || target) IS NULL THEN
      CONTINUE;
    END IF;
    FOR pol IN
      SELECT policyname
      FROM pg_policies
      WHERE schemaname = 'public' AND tablename = target
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, target);
    END LOOP;
  END LOOP;

  FOR snap IN
    SELECT tablename, policyname
    FROM public.gridiron_rls_policy_snapshot
  LOOP
    IF to_regclass('public.' || snap.tablename) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', snap.policyname, snap.tablename);
  END LOOP;

  FOR snap IN
    SELECT tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND (
        coalesce(qual, '') LIKE '%users_own_authorization%'
        OR coalesce(with_check, '') LIKE '%users_own_authorization%'
      )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', snap.policyname, snap.tablename);
  END LOOP;

  FOR snap IN
    SELECT grantee, table_name, privilege_type
    FROM public.gridiron_rls_privilege_snapshot
    WHERE column_name = ''
  LOOP
    IF to_regclass('public.' || snap.table_name) IS NULL THEN
      CONTINUE;
    END IF;
    IF snap.privilege_type !~ '^[A-Z]+$' THEN
      RAISE EXCEPTION 'rollback refused a snapshot privilege that is not an identifier';
    END IF;
    EXECUTE format(
      'GRANT %s ON TABLE public.%I TO %s',
      snap.privilege_type,
      snap.table_name,
      CASE WHEN snap.grantee IN ('PUBLIC', 'public') THEN 'PUBLIC' ELSE quote_ident(snap.grantee) END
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
    IF snap.privilege_type !~ '^[A-Z]+$' THEN
      RAISE EXCEPTION 'rollback refused a snapshot privilege that is not an identifier';
    END IF;
    EXECUTE format(
      'GRANT %s (%I) ON TABLE public.%I TO %s',
      snap.privilege_type,
      snap.column_name,
      snap.table_name,
      CASE WHEN snap.grantee IN ('PUBLIC', 'public') THEN 'PUBLIC' ELSE quote_ident(snap.grantee) END
    );
  END LOOP;

  IF to_regclass('public.gridiron_rls_function_snapshot') IS NOT NULL THEN
    FOR snap IN
      SELECT proname, definition
      FROM public.gridiron_rls_function_snapshot
    LOOP
      -- Whitelist: a single CREATE FUNCTION statement only. No blacklist of trailing verbs.
      IF snap.definition !~* '^[[:space:]]*CREATE([[:space:]]+OR[[:space:]]+REPLACE)?[[:space:]]+FUNCTION[[:space:]]+([a-z_][a-z0-9_]*\.)?[a-z_][a-z0-9_]*[[:space:]]*\(' THEN
        RAISE EXCEPTION 'rollback refused a snapshot function definition that is not a function restore';
      END IF;
      IF position(snap.proname in snap.definition) = 0 THEN
        RAISE EXCEPTION 'rollback refused a snapshot function definition that is not a function restore';
      END IF;
      IF snap.definition !~* 'LANGUAGE[[:space:]]+[a-z_]+' THEN
        RAISE EXCEPTION 'rollback refused a snapshot function definition that is not a function restore';
      END IF;
      IF snap.definition !~* '\$[a-zA-Z0-9_]*\$[[:space:]]*;[[:space:]]*$'
         AND snap.definition !~* '\$[a-zA-Z0-9_]*\$[[:space:]]*$' THEN
        RAISE EXCEPTION 'rollback refused a snapshot function definition that is not a single CREATE FUNCTION';
      END IF;
      IF snap.definition ~* '\$[a-zA-Z0-9_]*\$[[:space:]]*;[[:space:]]+\S' THEN
        RAISE EXCEPTION 'rollback refused a snapshot function definition with a trailing statement';
      END IF;
      EXECUTE snap.definition;
    END LOOP;
  END IF;

  FOR snap IN
    SELECT tablename, policyname, permissive, roles, cmd, qual, with_check
    FROM public.gridiron_rls_policy_snapshot
  LOOP
    IF to_regclass('public.' || snap.tablename) IS NULL THEN
      CONTINUE;
    END IF;
    IF coalesce(snap.qual, '') ~ '[;]|--|/\*|\$\$' OR coalesce(snap.with_check, '') ~ '[;]|--|/\*|\$\$' THEN
      RAISE EXCEPTION 'rollback refused a snapshot policy expression that is not a restore-safe predicate';
    END IF;
    role_list := '';
    FOREACH role_name IN ARRAY snap.roles
    LOOP
      IF role_name IN ('public', 'PUBLIC', '-') THEN
        role_list := CASE WHEN role_list = '' THEN 'PUBLIC' ELSE role_list || ', PUBLIC' END;
      ELSE
        role_list := CASE WHEN role_list = '' THEN quote_ident(role_name) ELSE role_list || ', ' || quote_ident(role_name) END;
      END IF;
    END LOOP;
    IF role_list = '' THEN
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

  IF to_regclass('public.athlete_profiles') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_guard_contact_authorized ON public.athlete_profiles';
    EXECUTE 'DROP TRIGGER IF EXISTS trg_guard_contact_authorized_insert ON public.athlete_profiles';
    EXECUTE 'DROP TRIGGER IF EXISTS trg_athlete_owner_match ON public.athlete_profiles';
  END IF;

  -- True inverse: drop migration-created consent trigger when it was not pre-snapshotted.
  IF to_regclass('public.parental_consents') IS NOT NULL THEN
    IF to_regclass('public.gridiron_rls_trigger_snapshot') IS NULL
       OR NOT EXISTS (
         SELECT 1 FROM public.gridiron_rls_trigger_snapshot WHERE tgname = 'trg_apply_parental_consent'
       ) THEN
      EXECUTE 'DROP TRIGGER IF EXISTS trg_apply_parental_consent ON public.parental_consents';
    END IF;
  END IF;

  IF to_regclass('public.gridiron_rls_trigger_snapshot') IS NOT NULL THEN
    FOR snap IN
      SELECT t.tgname, c.relname
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN public.gridiron_rls_trigger_snapshot s ON s.tgname = t.tgname
      WHERE n.nspname = 'public' AND NOT t.tgisinternal
    LOOP
      EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', snap.tgname, snap.relname);
    END LOOP;
    FOR snap IN
      SELECT tgname, definition
      FROM public.gridiron_rls_trigger_snapshot
    LOOP
      IF snap.definition !~* '^[[:space:]]*CREATE([[:space:]]+CONSTRAINT)?[[:space:]]+TRIGGER[[:space:]]' THEN
        RAISE EXCEPTION 'rollback refused a snapshot trigger definition that is not a trigger restore';
      END IF;
      EXECUTE snap.definition;
    END LOOP;
  END IF;

  FOREACH fn IN ARRAY ARRAY[
    'public.athlete_self_update_allowed(text)',
    'public.athlete_assert_self(text)',
    'public.athlete_private_academics()',
    'public.users_own_contact()',
    'public.users_own_authorization()',
    'public.fn_revoke_contact_authorization(text)',
    'public.fn_apply_parental_consent_authorization()',
    'public.fn_athlete_owner_match()',
    'public.fn_guard_contact_authorized()',
    'public.fn_guard_contact_authorized_insert()',
    'public.gridiron_rewrite_users_role_expr(text)'
  ]
  LOOP
    IF to_regclass('public.gridiron_rls_function_snapshot') IS NULL
       OR NOT EXISTS (
         SELECT 1
         FROM public.gridiron_rls_function_snapshot
         WHERE proname = split_part(replace(fn, 'public.', ''), '(', 1)
       ) THEN
      EXECUTE 'DROP FUNCTION IF EXISTS ' || fn;
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1
    FROM public.gridiron_rls_policy_snapshot saved
    WHERE to_regclass('public.' || saved.tablename) IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM pg_policies live
        WHERE live.schemaname = 'public'
          AND live.tablename = saved.tablename
          AND live.policyname = saved.policyname
      )
  ) THEN
    RAISE EXCEPTION 'rollback did not restore the snapshotted policy inventory';
  END IF;

  DROP TABLE IF EXISTS public.gridiron_rls_privilege_snapshot;
  DROP TABLE IF EXISTS public.gridiron_rls_policy_snapshot;
  DROP TABLE IF EXISTS public.gridiron_rls_function_snapshot;
  DROP TABLE IF EXISTS public.gridiron_rls_trigger_snapshot;
  DROP TABLE IF EXISTS public.gridiron_rls_apply_state;
END $$;

COMMIT;
