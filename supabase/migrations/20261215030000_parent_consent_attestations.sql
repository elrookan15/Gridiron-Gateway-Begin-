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
  apply_status TEXT NOT NULL DEFAULT 'applied' CHECK (apply_status IN ('applying', 'applied')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  lease_expires_at TIMESTAMPTZ,
  lease_token TEXT
);
ALTER TABLE public.rallysafe_stripe_events
  ADD COLUMN IF NOT EXISTS apply_status TEXT NOT NULL DEFAULT 'applied';
ALTER TABLE public.rallysafe_stripe_events
  ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ;
ALTER TABLE public.rallysafe_stripe_events
  ADD COLUMN IF NOT EXISTS lease_token TEXT;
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

CREATE OR REPLACE FUNCTION public.rallysafe_release_with_audit(
  p_campaign_id text,
  p_held_cents integer,
  p_amount_cents integer,
  p_school_id text,
  p_disbursed_cents integer,
  p_milestone_id text,
  p_officer_id text,
  p_transfer_id text
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  claimed integer := 0;
BEGIN
  INSERT INTO public.rallysafe_escrow_audit (
    campaign_id, milestone_id, officer_id, transfer_id, school_id, status
  ) VALUES (
    p_campaign_id, p_milestone_id, p_officer_id, p_transfer_id, p_school_id, 'RELEASE_PENDING'
  );

  UPDATE public.rallysafe_escrow_campaigns
  SET escrow_status = 'RELEASED',
      disbursed_cents = p_disbursed_cents,
      held_cents = 0,
      updated_at = NOW()
  WHERE campaign_id = p_campaign_id
    AND escrow_status = 'FUNDED'
    AND held_cents = p_held_cents
    AND amount_usd_cents = p_amount_cents
    AND clearinghouse_status = 'CLEARED'
    AND stripe_milestone_verified = true
    AND school_id = p_school_id
    AND held_cents > 0;
  GET DIAGNOSTICS claimed = ROW_COUNT;
  IF claimed <> 1 THEN
    RAISE EXCEPTION 'ESCROW_RELEASE_CONFLICT';
  END IF;

  UPDATE public.rallysafe_escrow_audit
  SET status = 'RELEASED'
  WHERE campaign_id = p_campaign_id
    AND transfer_id = p_transfer_id
    AND status = 'RELEASE_PENDING';
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.rallysafe_release_with_audit(text, integer, integer, text, integer, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rallysafe_release_with_audit(text, integer, integer, text, integer, text, text, text) TO service_role;

DO $$
BEGIN
  IF to_regclass('public.rallysafe_escrow_campaigns') IS NOT NULL THEN
    ALTER TABLE public.rallysafe_escrow_campaigns
      ADD COLUMN IF NOT EXISTS row_version INTEGER NOT NULL DEFAULT 1;
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.parent_consent_attestations TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.athlete_school_bindings TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.directory_trusted_locks TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.rallysafe_stripe_events TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.rallysafe_escrow_audit TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.rallysafe_escrow_audit_id_seq TO service_role;
DO $$
BEGIN
  IF to_regclass('public.rallysafe_escrow_campaigns') IS NOT NULL THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.rallysafe_escrow_campaigns TO service_role;
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public.combine_laser_entries') IS NOT NULL THEN
    ALTER TABLE public.combine_laser_entries ADD COLUMN IF NOT EXISTS athlete_id TEXT;
    ALTER TABLE public.combine_laser_entries ADD COLUMN IF NOT EXISTS school_id TEXT;
  END IF;
END $$;
