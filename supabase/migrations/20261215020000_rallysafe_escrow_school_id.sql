-- Persist RallySafe campaign tenant. Do not apply from this PR without operator sign-off.
ALTER TABLE public.rallysafe_escrow_campaigns
  ADD COLUMN IF NOT EXISTS school_id TEXT;

CREATE INDEX IF NOT EXISTS idx_rallysafe_escrow_school
  ON public.rallysafe_escrow_campaigns (school_id);
