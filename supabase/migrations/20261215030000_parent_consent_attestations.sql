-- Officer and athlete consent attestations used by Express messaging facts.
-- Service role writes. No anon or authenticated policies.
-- Do not apply this migration from the pull request.
-- Production consent writes return 503 until this migration is applied and
-- SUPABASE_SERVICE_ROLE_KEY can upsert parent_consent_attestations.
-- Apply this file before deploying the Express build that persists consent.

CREATE TABLE IF NOT EXISTS public.parent_consent_attestations (
  id TEXT PRIMARY KEY,
  athlete_id TEXT NOT NULL,
  school_id TEXT NOT NULL,
  athlete_age INTEGER,
  minor_safety_status TEXT NOT NULL,
  consent_scope TEXT[] NOT NULL,
  revoked_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS parent_consent_attestations_athlete_idx
  ON public.parent_consent_attestations (athlete_id);

ALTER TABLE public.parent_consent_attestations ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.athlete_school_bindings (
  athlete_id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.athlete_school_bindings ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.directory_trusted_locks (
  school_id TEXT PRIMARY KEY,
  data_source TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.directory_trusted_locks ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.rallysafe_stripe_events (
  event_id TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.rallysafe_stripe_events ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.rallysafe_escrow_audit (
  id BIGSERIAL PRIMARY KEY,
  campaign_id TEXT NOT NULL,
  milestone_id TEXT NOT NULL,
  officer_id TEXT NOT NULL,
  transfer_id TEXT NOT NULL,
  school_id TEXT,
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.rallysafe_escrow_audit ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF to_regclass('public.combine_laser_entries') IS NOT NULL THEN
    ALTER TABLE public.combine_laser_entries ADD COLUMN IF NOT EXISTS athlete_id TEXT;
    ALTER TABLE public.combine_laser_entries ADD COLUMN IF NOT EXISTS school_id TEXT;
  END IF;
END $$;
