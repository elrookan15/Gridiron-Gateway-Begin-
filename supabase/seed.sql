-- =============================================================================
-- Gridiron Gateway — DEMO SEED DATA (fictional sample records)
-- =============================================================================
-- Purpose: make every wired tab render non-empty in a TEST database.
-- Run ONLY against a local/dev Supabase project (supabase db reset applies
-- this automatically, or paste into the SQL editor of a test project).
-- NEVER run against production: every row is labeled DEMO on purpose.
--
-- Idempotent: deterministic ids + ON CONFLICT DO NOTHING throughout.
-- Schema-guarded: sections whose tables/columns do not exist in the target
-- database are skipped with a NOTICE instead of failing the whole seed.
-- Column names verified against schema.production.sql + supabase/migrations/.
-- Coach emails/phones stay NULL — never invent contacts.
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- schools (schema.production.sql: school_id VARCHAR PK)
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.schools') IS NULL THEN
    RAISE NOTICE 'seed: public.schools missing, skipping schools';
    RETURN;
  END IF;
  INSERT INTO public.schools
    (school_id, institution_name, mascot, abbreviation, tier, conference,
     city, state, primary_color, secondary_color, stadium_capacity)
  VALUES
    ('demo-fbs-alabama', 'Alabama (Demo)', 'Crimson Tide', 'ALA', 'FBS_POWER_4', 'SEC (Demo)', 'Tuscaloosa', 'AL', '#9E1B32', '#FFFFFF', 100077),
    ('demo-fbs-texas', 'Texas (Demo)', 'Longhorns', 'TEX', 'FBS_POWER_4', 'SEC (Demo)', 'Austin', 'TX', '#BF5700', '#FFFFFF', 100119),
    ('demo-fbs-georgia', 'Georgia (Demo)', 'Bulldogs', 'UGA', 'FBS_POWER_4', 'SEC (Demo)', 'Athens', 'GA', '#BA0C2F', '#000000', 92746),
    ('demo-fbs-ohio-state', 'Ohio State (Demo)', 'Buckeyes', 'OSU', 'FBS_POWER_4', 'Big Ten (Demo)', 'Columbus', 'OH', '#BB0000', '#666666', 102780),
    ('demo-g5-boise-state', 'Boise State (Demo)', 'Broncos', 'BSU', 'FBS_GROUP_OF_5', 'Mountain West (Demo)', 'Boise', 'ID', '#0033A0', '#D64309', 36387),
    ('demo-fcs-north-dakota-state', 'North Dakota State (Demo)', 'Bison', 'NDSU', 'FCS', 'MVFC (Demo)', 'Fargo', 'ND', '#0A5640', '#FFC72C', 18700),
    ('demo-d2-valdosta-state', 'Valdosta State (Demo)', 'Blazers', 'VSU', 'D2', 'GSC (Demo)', 'Valdosta', 'GA', '#BA0C2F', '#000000', 11000),
    ('demo-juco-hutchinson', 'Hutchinson CC (Demo)', 'Blue Dragons', 'HCC', 'JUCO', 'KJCCC (Demo)', 'Hutchinson', 'KS', '#003087', '#C8102E', 6000)
  ON CONFLICT (school_id) DO NOTHING;
END $$;

-- ---------------------------------------------------------------------------
-- college_coaches (coach_id UUID PK — deterministic demo UUIDs)
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.college_coaches') IS NULL THEN
    RAISE NOTICE 'seed: public.college_coaches missing, skipping coaches';
    RETURN;
  END IF;
  INSERT INTO public.college_coaches
    (coach_id, school_id, full_name, title, email, office_phone)
  VALUES
    ('00000000-0000-4000-8000-000000000101', 'demo-fbs-alabama', 'Demo Head Coach (Demo)', 'Head Coach', NULL, NULL),
    ('00000000-0000-4000-8000-000000000102', 'demo-fbs-alabama', 'Demo Recruiting Coordinator (Demo)', 'Recruiting Coordinator', NULL, NULL),
    ('00000000-0000-4000-8000-000000000103', 'demo-fbs-alabama', 'Demo Wide Receivers Coach (Demo)', 'Wide Receivers Coach', NULL, NULL),
    ('00000000-0000-4000-8000-000000000104', 'demo-fbs-texas', 'Demo Head Coach (Demo)', 'Head Coach', NULL, NULL),
    ('00000000-0000-4000-8000-000000000105', 'demo-fbs-texas', 'Demo Quarterbacks Coach (Demo)', 'Quarterbacks Coach', NULL, NULL),
    ('00000000-0000-4000-8000-000000000106', 'demo-fbs-georgia', 'Demo Head Coach (Demo)', 'Head Coach', NULL, NULL),
    ('00000000-0000-4000-8000-000000000107', 'demo-fbs-georgia', 'Demo Defensive Coordinator (Demo)', 'Defensive Coordinator', NULL, NULL),
    ('00000000-0000-4000-8000-000000000108', 'demo-fbs-ohio-state', 'Demo Head Coach (Demo)', 'Head Coach', NULL, NULL),
    ('00000000-0000-4000-8000-000000000109', 'demo-g5-boise-state', 'Demo Head Coach (Demo)', 'Head Coach', NULL, NULL),
    ('00000000-0000-4000-8000-000000000110', 'demo-fcs-north-dakota-state', 'Demo Head Coach (Demo)', 'Head Coach', NULL, NULL),
    ('00000000-0000-4000-8000-000000000111', 'demo-d2-valdosta-state', 'Demo Head Coach (Demo)', 'Head Coach', NULL, NULL),
    ('00000000-0000-4000-8000-000000000112', 'demo-juco-hutchinson', 'Demo Head Coach (Demo)', 'Head Coach', NULL, NULL)
  ON CONFLICT (coach_id) DO NOTHING;
END $$;

-- ---------------------------------------------------------------------------
-- athlete_profiles — production lean shape only (athlete_id VARCHAR PK).
-- The MVP schema.sql shape (user_id UUID FK) is intentionally NOT seeded:
-- those rows belong to real auth users. Guard checks the column exists.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.athlete_profiles') IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'athlete_profiles'
         AND column_name = 'athlete_id'
     ) THEN
    RAISE NOTICE 'seed: lean athlete_profiles(athlete_id) not present, skipping athletes';
    RETURN;
  END IF;
  INSERT INTO public.athlete_profiles
    (athlete_id, first_name, last_name, grad_year, primary_position, state,
     star_rating, true_speed_mph, cognition_score)
  VALUES
    ('demo-athlete-1', 'Demo', 'Quarterback One', 2027, 'QB', 'TX', 5, 21.40, 92),
    ('demo-athlete-2', 'Demo', 'Wideout Two', 2027, 'WR', 'FL', 5, 22.80, 88),
    ('demo-athlete-3', 'Demo', 'Edge Three', 2026, 'EDGE', 'GA', 5, 21.90, 85),
    ('demo-athlete-4', 'Demo', 'Tackle Four', 2027, 'OT', 'OH', 4, 17.20, 90),
    ('demo-athlete-5', 'Demo', 'Corner Five', 2026, 'CB', 'CA', 4, 22.10, 84),
    ('demo-athlete-6', 'Demo', 'Runner Six', 2028, 'RB', 'AL', 4, 22.50, 80),
    ('demo-athlete-7', 'Demo', 'Linebacker Seven', 2027, 'LB', 'LA', 4, 20.60, 87),
    ('demo-athlete-8', 'Demo', 'Safety Eight', 2026, 'S', 'TX', 4, 21.70, 89),
    ('demo-athlete-9', 'Demo', 'Tightend Nine', 2027, 'TE', 'PA', 4, 20.10, 91),
    ('demo-athlete-10', 'Demo', 'Tackle Ten', 2028, 'DT', 'GA', 4, 18.40, 82),
    ('demo-athlete-11', 'Demo', 'Receiver Eleven', 2026, 'WR', 'AZ', 3, 21.20, 79),
    ('demo-athlete-12', 'Demo', 'Quarterback Twelve', 2028, 'QB', 'TN', 3, 20.80, 86)
  ON CONFLICT (athlete_id) DO NOTHING;
END $$;

-- ---------------------------------------------------------------------------
-- transfer_portal_entries (migration 20260816140000)
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.transfer_portal_entries') IS NULL THEN
    RAISE NOTICE 'seed: transfer_portal_entries missing, skipping transfers';
    RETURN;
  END IF;
  INSERT INTO public.transfer_portal_entries
    (id, athlete_id, athlete_name, position, star_rating, transfer_type,
     eligibility_remaining, origin_school_id, origin_school_name,
     origin_primary_color, destination_school_id, destination_school_name,
     destination_primary_color, entry_date, status)
  VALUES
    ('00000000-0000-4000-8000-000000000201', 'demo-athlete-3', 'Demo Edge Three', 'EDGE', 5,
     'UNDERGRADUATE', 2, 'demo-fbs-georgia', 'Georgia (Demo)', '#BA0C2F',
     NULL, NULL, NULL, '2026-01-02T00:00:00Z', 'ACTIVE'),
    ('00000000-0000-4000-8000-000000000202', 'demo-athlete-5', 'Demo Corner Five', 'CB', 4,
     'GRADUATE', 1, 'demo-g5-boise-state', 'Boise State (Demo)', '#0033A0',
     'demo-fbs-alabama', 'Alabama (Demo)', '#9E1B32', '2026-01-03T00:00:00Z', 'MATRICULATED'),
    ('00000000-0000-4000-8000-000000000203', 'demo-athlete-8', 'Demo Safety Eight', 'S', 4,
     'UNDERGRADUATE', 3, 'demo-fbs-texas', 'Texas (Demo)', '#BF5700',
     NULL, NULL, NULL, '2026-01-04T00:00:00Z', 'WITHDRAWN')
  ON CONFLICT (id) DO NOTHING;
END $$;

-- ---------------------------------------------------------------------------
-- compliance_audit_logs (migration 20260817120000; append-only ledger —
-- seed inserts once, ON CONFLICT keeps reruns from duplicating)
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.compliance_audit_logs') IS NULL THEN
    RAISE NOTICE 'seed: compliance_audit_logs missing, skipping audit logs';
    RETURN;
  END IF;
  INSERT INTO public.compliance_audit_logs
    (id, school_id, coach_id, athlete_id, action_type, clearance_status,
     notes, flagged_keywords, created_at)
  VALUES
    ('00000000-0000-4000-8000-000000000301', 'demo-fbs-alabama', 'demo-coach-1',
     'demo-athlete-1', 'DIRECT_MESSAGE', 'CLEARED',
     'DEMO DATA — sample cleared contact-period message.', '{}', '2026-01-05T12:00:00Z'),
    ('00000000-0000-4000-8000-000000000302', 'demo-fbs-alabama', 'demo-coach-2',
     'demo-athlete-6', 'DIRECT_MESSAGE', 'BLOCKED_MINOR_CONSENT',
     'DEMO DATA — sample block: parental consent not on file.', '{}', '2026-01-05T13:00:00Z'),
    ('00000000-0000-4000-8000-000000000303', 'demo-fbs-texas', 'demo-coach-4',
     'demo-athlete-2', 'OFFER_EXTENSION', 'BLOCKED_CALENDAR',
     'DEMO DATA — sample block: dead period.', '{}', '2026-01-05T14:00:00Z')
  ON CONFLICT (id) DO NOTHING;
END $$;

-- ---------------------------------------------------------------------------
-- parental_consents (migration 20260816120000) — one demo consent so the
-- Parent Consent surface has a granted example. Fictional guardian.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.parental_consents') IS NULL THEN
    RAISE NOTICE 'seed: parental_consents missing, skipping consent';
    RETURN;
  END IF;
  INSERT INTO public.parental_consents
    (id, athlete_id, parent_name, parent_email, relationship,
     coppa_consent, messaging_consent, biometric_consent, digital_signature)
  VALUES
    ('00000000-0000-4000-8000-000000000401', 'demo-athlete-1',
     'Demo Guardian', 'demo-guardian@example.invalid', 'LEGAL_GUARDIAN',
     TRUE, TRUE, TRUE, 'Demo Guardian')
  ON CONFLICT (id) DO NOTHING;
END $$;

-- ---------------------------------------------------------------------------
-- scholarship_offers / Recruiting Pipeline: KNOWN SCHEMA CONFLICT.
-- schema.sql defines school_id UUID FK -> schools_mvp_archive and
-- athlete_id UUID FK -> MVP athlete_profiles(user_id), while the pipeline
-- UI + JWT claim use production VARCHAR school ids (e.g. demo-fbs-alabama).
-- Seeding offers against the UUID shape would require fake auth users, so
-- this section only seeds when school_id is a text/varchar column.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  school_id_type TEXT;
BEGIN
  IF to_regclass('public.scholarship_offers') IS NULL THEN
    RAISE NOTICE 'seed: scholarship_offers missing, skipping pipeline offers';
    RETURN;
  END IF;
  SELECT data_type INTO school_id_type
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'scholarship_offers'
    AND column_name = 'school_id';
  IF school_id_type NOT IN ('text', 'character varying') THEN
    RAISE NOTICE 'seed: scholarship_offers.school_id is % (UUID/MVP shape); pipeline offers not seeded — use VITE_DEMO_MODE for the Kanban, or migrate offers to VARCHAR school ids', school_id_type;
    RETURN;
  END IF;
  INSERT INTO public.scholarship_offers
    (id, athlete_id, school_id, is_official, offer_date, commitment_status, notes)
  VALUES
    ('00000000-0000-4000-8000-000000000501', 'demo-athlete-1', 'demo-fbs-alabama', FALSE, '2026-01-05', 'Uncommitted', 'DEMO DATA'),
    ('00000000-0000-4000-8000-000000000502', 'demo-athlete-2', 'demo-fbs-alabama', FALSE, '2026-01-06', 'Uncommitted', 'DEMO DATA'),
    ('00000000-0000-4000-8000-000000000503', 'demo-athlete-3', 'demo-fbs-alabama', TRUE, '2026-01-07', 'Uncommitted', 'DEMO DATA'),
    ('00000000-0000-4000-8000-000000000504', 'demo-athlete-4', 'demo-fbs-alabama', TRUE, '2026-01-08', 'Uncommitted', 'DEMO DATA'),
    ('00000000-0000-4000-8000-000000000505', 'demo-athlete-5', 'demo-fbs-alabama', TRUE, '2026-01-09', 'Uncommitted', 'DEMO DATA'),
    ('00000000-0000-4000-8000-000000000506', 'demo-athlete-6', 'demo-fbs-alabama', TRUE, '2026-01-10', 'Uncommitted', '[pipeline:Official Visit] DEMO DATA'),
    ('00000000-0000-4000-8000-000000000507', 'demo-athlete-7', 'demo-fbs-alabama', TRUE, '2026-01-11', 'Uncommitted', '[pipeline:Official Visit] DEMO DATA'),
    ('00000000-0000-4000-8000-000000000508', 'demo-athlete-8', 'demo-fbs-alabama', TRUE, '2026-01-12', 'Committed', 'DEMO DATA')
  ON CONFLICT (id) DO NOTHING;
END $$;

COMMIT;
