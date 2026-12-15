-- Executable rollback for 20261215010000_athlete_column_split_and_ingest_rls.sql.
-- Do not run this from the pull request. An operator runs it only to reverse a completed apply.
-- This script does not drop relations and does not delete rows.
-- It does not restore coach email, phone, or users PII column grants.

DROP TRIGGER IF EXISTS trg_guard_contact_authorized ON public.athlete_profiles;
DROP TRIGGER IF EXISTS trg_guard_contact_authorized_insert ON public.athlete_profiles;
DROP FUNCTION IF EXISTS public.fn_guard_contact_authorized();
DROP FUNCTION IF EXISTS public.fn_guard_contact_authorized_insert();
DROP FUNCTION IF EXISTS public.athlete_private_academics();
DROP FUNCTION IF EXISTS public.users_own_contact();

DROP POLICY IF EXISTS users_select_authenticated ON public.users;
DROP POLICY IF EXISTS "Users can view public user profiles" ON public.users;
CREATE POLICY "Users can view public user profiles"
  ON public.users
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS college_coaches_public_read ON public.college_coaches;
DROP POLICY IF EXISTS "college_coaches_public_read" ON public.college_coaches;
CREATE POLICY "college_coaches_public_read"
  ON public.college_coaches
  FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS program_directory_public_read ON public.program_directory;
DROP POLICY IF EXISTS coaching_staff_public_read ON public.coaching_staff;
