# Federov Defect Ledger

Index for Correction Contracts (see `.cursor/rules/fedorov-core.mdc` §4).
Also cross-check root [`MISTAKE_LEDGER.md`](../MISTAKE_LEDGER.md).

## Index

| Date | Title | Category | Persona | Status |
|---|---|---|---|---|
| 2026-09-07 | Compliance clock-drift (ML-001) | compliance | qa | Active — see MISTAKE_LEDGER |
| 2026-09-09 | Dual schools / MVP archive dossier debt | persistence | integration | Superseded — archive dropped via dossier cleanup migration |
| 2026-09-20 | NCAA Recruiting Auditor ASP v1.0 land | compliance | integration | Active — packages/ncaa-recruiting-auditor |
| 2026-09-22 | ASP fail-closed CodeRabbit majors (HALT/tz/slice) | compliance | integration | Active |
| 2026-09-22 | Health audit baseline (CI Cursor/** + orphan suites) | other | qa | Active — see docs/audits/2026-09-22-health-audit.md |
| 2026-09-22 | Stripe whsec fail-closed + schema schools DDL split | security / persistence | integration | Active |
| 2026-12-15 | Strict TypeScript and orphan CI gates | other | qa | Active |
| 2026-12-15 | Retired host references removed; deploy target TBD | other | devops | Active |
| 2026-12-15 | athlete_profiles public read exposed academics; ingest tables lacked RLS gate | supabase-rls | security | Active |
| 2026-12-15 | RLS migration aborted on the lean production shape before college_coaches protection | supabase-rls | security | Active |
| 2026-12-15 | RLS gate pinned Postgres bins to 15-17 while CI installed 18 | supabase-rls | qa | Active |
| 2026-12-15 | Consent depth bypass, surviving write grants, and unrestored rollback | supabase-rls | security | Active |
| 2026-12-15 | Rollback dropped guards before the snapshot check | supabase-rls | security | Active |
| 2026-12-15 | Athlete ranking self-edit, wiped users update, and invented rollback grants | supabase-rls | security | Active |
| 2026-12-15 | users.role rewrite missed deparsed policies and rollback was not an inverse | supabase-rls | security | Active |
| 2026-12-15 | users.role rewrite missed canonical shapes and rollback left dependent policies | supabase-rls | security | Active |
| 2026-12-15 | Rollback restored a policy subset and rewrite left JOIN users policies | supabase-rls | security | Active |
| 2026-12-15 | Comma-join hang risk, auth.role false positive, consent multi-key | supabase-rls | security | Active |
| 2026-12-15 | Leftover .role, capture coupling, dual-key consent, consent-trigger rollback | supabase-rls | security | Active |

## Entries

## [2026-09-07] Compliance Test Clock-Drift / September 2026 Boundary Violation

- Category: compliance
- Persona: qa
- File(s): `src/complianceTestSuite.ts`
- Root Cause: Tests relied on runner system clock inside seeded August 2026 windows.
- Patch: Explicit `override_timestamp` on Group B evaluations.
- Red Test: Runner date ≥ 2026-09 fails calendar window asserts without override.
- Green Test: `override_timestamp: "2026-08-15T12:00:00.000Z"` passes.
- Regression Guard: Always supply static override for temporal DB seeds.
- Recurrence Count: 1
- Status: Active (mirrored from ML-001)

## [2026-09-09] Dual schools MVP archive blocking production dossier joins

- Category: persistence
- Persona: integration
- File(s): `scholarship_offers`, `schools_mvp_archive`, `src/services/schoolsApi.ts`
- Root Cause: Post-cutover offers FK pointed at UUID `schools_mvp_archive` while SPA directory used production `schools.school_id`.
- Patch: Migration `20260911120000_dossier_offers_production_schools.sql`; `mapProductionOfferSchool`.
- Red Test: Dossier select `schools(id, name)` fails against production columns.
- Green Test: Anon/REST FK to `schools(school_id)`; archive relation gone.
- Regression Guard: Dossier mapper suite + pre-commit gate.
- Recurrence Count: 1
- Status: Superseded (archive dropped on live project)

## [2026-09-20] NCAA Recruiting Auditor ASP v1.0 land

- Category: compliance
- Persona: integration
- File(s): `packages/ncaa-recruiting-auditor/**`
- Root Cause: Frozen ASP v1.0 package needed a durable home in-repo without merging into `src/complianceEngine.ts` or inventing Slice 2 ledgers.
- Patch: Self-contained package under `packages/ncaa-recruiting-auditor/` + root script `test:ncaa-auditor-asp`.
- Red Test: Absent package → no CI surface for July 10 PeriodGate vectors.
- Green Test: `npm run test:ncaa-auditor-asp` → 6/6 vitest pass.
- Regression Guard: `src/periodGate.test.ts` July/August/TZ vectors; `vitest.config.ts` isolates from root Vite config.
- Residual Risk: Not wired into live `complianceEngine` / message send path; bylaw strings are architectural assertions only.
- Recurrence Count: 1
- Status: Active

## [2026-09-22] ASP fail-closed CodeRabbit majors (HALT / tz / slice / location)

- Category: compliance
- Persona: integration
- File(s): `packages/ncaa-recruiting-auditor/src/{auditComplianceBatch,periodGate,sessionEnvelope,periodGate.test}.ts`
- Root Cause: HALT prospects skipped → CLEAR; non-FBS sessions CLEAR; UTC default for missing tz; open location string; offset-free timestamp_text; dropped booster/direction metadata.
- Patch: EXTRACTOR_HALT quarantine; SLICE_NOT_IMPLEMENTED outside FOOTBALL/FBS; no UTC default; LocationSchema on raw+enriched; offset-bearing parse only; preserve consumed metadata fields. Narrow year scope in PeriodGate only (frozen `FBS-2026-*` table) — no invented calendarResolver year lock.
- Red Test: HALT-only / FCS / missing tz previously CLEAR or PERMISSIBLE.
- Green Test: `npm run test:ncaa-auditor-asp` → 13/13 (6 July + 7 fail-closed).
- Regression Guard: vitest fail-closed suite in `periodGate.test.ts`.
- Residual Risk: Slice 2 still deferred; live complianceEngine not wired.
- Recurrence Count: 1
- Status: Active

## [2026-09-22] Health audit baseline — CI Cursor/** filter + orphan suite scripts

- Category: other
- Persona: qa
- File(s): `docs/audits/2026-09-22-health-audit.md`, `.github/workflows/ci.yml`, `package.json`, `scripts/runAllPreCommitChecks.ts`
- Root Cause: No committed evidence-backed health baseline; CI push filter missed `Cursor/**` agent branches; gemini/gcs step titles drifted from suite counts; two TestSuites lacked npm scripts.
- Patch: Audit markdown; add `Cursor/**` to CI push branches; correct 11/11 and 10/10 labels; wire `test:nil-valuation` / `test:ncaa-clearance`.
- Red Test: Push to `Cursor/*` did not match `cursor/**` filter (case-sensitive); suite output 11/11 vs CI claim 9/9.
- Green Test: Full matrix in audit doc — lint/build/pre-commit/`test:*` EXIT 0 on 2026-09-22 runner.
- Regression Guard: CI titles match suite prints; orphan scripts in `package.json`.
- Recurrence Count: 1
- Status: Active

## [2026-09-22] Stripe webhook demo secret fail-closed + schema.sql schools DDL split

- Category: security / persistence
- Persona: integration
- File(s): `src/lib/stripeWebhookSecret.ts`, `src/serverSecurity.ts`, `src/stripe-webhook-verification.ts`, `schema.sql`, `docs/schema-source-of-truth.md`, suites + CI
- Root Cause: (1) Silent `whsec_mock_*` fallback when `STRIPE_WEBHOOK_SECRET` unset allowed forged webhooks in non-prod that looks like prod. (2) `schema.sql` defined conflicting `CREATE TABLE schools` (VARCHAR vs UUID) plus duplicate `college_coaches` / `athlete_profiles`.
- Patch: `resolveStripeWebhookSecret()` — demo only with `ALLOW_STRIPE_DEMO_WEBHOOK_SECRET=1` or `NODE_ENV=test`; middleware/handler 503 without secret; MVP schools → `schools_mvp_archive`; SoT doc; integrity + secret suites wired to CI/pre-commit.
- Red Test: Missing secret / demo secret without hatch → reject; second `CREATE TABLE schools` would fail integrity suite.
- Green Test: `npm run test:stripe-webhook` 12/12; `npm run test:schema-sql` 9/9; `npm run lint` + `npm run test:pre-commit` EXIT 0 (2026-09-22).
- Regression Guard: CI steps `test:stripe-webhook` + `test:schema-sql`; static CREATE TABLE count asserts.
- Residual Risk: Live Stripe `constructEvent` still demo-HMAC; mockData secondary UI (P1-3) untouched; fresh full `schema.sql` apply not executed against a live Postgres in this run.
- Recurrence Count: 1
- Status: Active

## [2026-12-15] Strict TypeScript and orphan CI gates

- Category: other
- Persona: qa
- File(s): `tsconfig.json`, `.github/workflows/ci.yml`, `src/ciOrphanSuiteTest.ts`, `scripts/chromeSmoke.ts`, `scripts/runAllPreCommitChecks.ts`
- Root Cause: Chrome smoke treated exit 124 and an empty `#root` as success, and it hit the Vite dev server. Pre-commit called the ASP suite without nested dependencies. The orphan gate only searched workflow text. A weaker RLS suite on this branch would add/add conflict with the RLS PR.
- Patch: Smoke the production `npm start` bundle, require exit 0, hydrated footer text, and `/assets/` scripts, and reject `/src/main.tsx`. Pre-commit runs nested `npm ci` when vitest is absent. Orphan gate executes each suite and checks its result line. Drop `rlsPolicyTestSuite` from this branch.
- Red Test: Blank page at port 3017 passed the previous smoke (`blank_old:0`).
- Green Test: New smoke must fail that blank page and pass the production bundle. Orphan execution and pre-commit must exit 0.
- Regression Guard: CI production smoke plus `test:ci-orphans`, which executes the suites.
- Residual Risk: GitHub runner Chrome is UNVERIFIED until CI finishes. Smoke checks dumped HTML, not click paths. RLS allowlist gate stays on the RLS PR.
- Recurrence Count: 1
- Status: Active
- Audit: 2026-12-15, Jonathan, fix-first strict/CI slice.

## [2026-12-15] Orphan gate must not ban the RLS suite

- Category: other
- Persona: qa
- File(s): `src/ciOrphanSuiteTest.ts`
- Root Cause: The orphan gate failed when `src/rlsPolicyTestSuite.ts` or `test:rls-policy` existed. That blocks CI after the RLS PR and this PR both land.
- Patch: Absence is allowed. If the suite file and script are both present, execute the suite and require its pass line. A file without the script, or the reverse, fails.
- Red Test: The previous gate failed solely because the RLS suite existed.
- Green Test: `npx tsx src/ciOrphanSuiteTest.ts` passes on this branch with the suite absent. A copied RLS suite must be executed rather than rejected for existing.
- Regression Guard: `test:ci-orphans`.
- Residual Risk: The RLS suite body is owned by the RLS PR. This branch does not add that file.
- Recurrence Count: 1
- Status: Active

## [2026-12-15] Retired host references removed; deploy target TBD

- Category: other
- Persona: devops
- File(s): `.cursor/rules/fedorov-devops.mdc`, `README.md`, `docs/GRIDIRON_GATEWAY_OVERVIEW.md`, `src/noHostPinTestSuite.ts`
- Root Cause: The devops rule still named a host that Jonathan removed from the product. Deploy docs did not say the target is undecided.
- Patch: Replace that rule line. README and overview state deployment target TBD: Cloud Run or Firebase Hosting, Jonathan deciding. Guard checks tracked files, `package.json`, and the absent host manifest.
- Red Test: `git grep -n -i` on the retired host name matched `.cursor/rules/fedorov-devops.mdc:23` before the edit.
- Green Test: `npx tsx src/noHostPinTestSuite.ts` passes after the scrub.
- Regression Guard: CI `test:no-host-pin` and pre-commit step 16.
- Residual Risk: GitHub repository homepage URL is account metadata, not a repo file, and was not changed. UNVERIFIED whether any external deploy still points at the old host.
- Recurrence Count: 1
- Status: Active
- Audit: 2026-12-15, Jonathan, remove retired host from repo docs. No deploy.

## [2026-12-15] athlete_profiles public read exposed academics; ingest tables lacked RLS gate

- Category: supabase-rls
- Persona: security
- File(s): `supabase/migrations/20261215010000_athlete_column_split_and_ingest_rls.sql`, `src/rlsPolicyTestSuite.ts`
- Root Cause: `athlete_profiles_public_read` uses `USING (true)`, so table-wide SELECT would expose GPA/SAT/NCAA id if those columns exist. `program_directory` / `coaching_staff` had no enable-RLS migration in repo.
- Patch: Revoke table and per-column SELECT from PUBLIC, anon, and authenticated before re-granting parsed allowlists. `college_coaches` public grant excludes `email` and `office_phone`; SPA directory select stops requesting those columns. `fn_guard_contact_authorized` rejects a direct `contact_authorized` change unless `pg_trigger_depth() >= 2`, so the parental-consent trigger can still authorize. Rollback notes are in the migration.
- Red Test: Inserting `sat_score` into `scouting_columns` left the previous suite at exit 0. The revised suite fails that mutation. Unpatched migration fails the revised suite.
- Green Test: `npx tsx src/rlsPolicyTestSuite.ts` passes after the allowlist, PUBLIC revoke, college_coaches split, COPPA guard, rollback notes, and SPA select change. SQL not executed against live Postgres.
- Regression Guard: CI `test:rls-policy` parses each allowlist ARRAY and fails if a private column is added.
- Residual Risk: Live apply UNVERIFIED and must stay merge-only. Consent trigger depth is inferred from PostgreSQL trigger nesting, not executed here. Owner SUPERUSER can drop the guard trigger.
- Recurrence Count: 1
- Status: Active
- Audit: 2026-12-15, Jonathan approved fix-first slice, RLS hardening migration not applied to live.

## [2026-12-15] RLS migration skipped controls and left write grants

- Category: supabase-rls
- Persona: security
- File(s): `supabase/migrations/20261215010000_athlete_column_split_and_ingest_rls.sql`, `supabase/rollbacks/20261215010000_athlete_column_split_and_ingest_rls.rollback.sql`, `src/rlsPolicyTestSuite.ts`
- Root Cause: Missing tables returned with NOTICE. college_coaches had no in-migration policy assert. INSERT, UPDATE, DELETE, and TRUNCATE stayed granted. An insert could set contact_authorized. Guard functions had no search_path revoke. users email, phone, date of birth, and role updates stayed exposed. Rollback was comments only. The suite ignored an extra GRANT SELECT of a private column.
- Patch: Fail the migration if a required table or column is missing. Assert the college_coaches read policy. Revoke write and TRUNCATE. Reject contact_authorized on insert. Pin search_path and revoke function execute. Hide users PII behind users_own_contact and revoke role updates. Add an executable rollback file. Fail the suite if any GRANT SELECT list names a private column.
- Red Test: Appending `GRANT SELECT (sat_score)` failed the revised suite. The previous suite only inspected allowlist arrays.
- Green Test: `npx tsx src/rlsPolicyTestSuite.ts` passed after the mutation was removed. `npx tsc --noEmit` exited 0.
- Regression Guard: `test:rls-policy`.
- Residual Risk: Migration not applied. Trigger behavior on Postgres remains UNVERIFIED. Table owner can still disable triggers.
- Recurrence Count: 1
- Status: Superseded

## [2026-12-15] RLS migration aborted on the lean production shape before college_coaches protection

- Category: supabase-rls
- Persona: security
- File(s): `supabase/migrations/20261215010000_athlete_column_split_and_ingest_rls.sql`, `supabase/rollbacks/20261215010000_athlete_column_split_and_ingest_rls.rollback.sql`, `src/rlsPolicyTestSuite.ts`, `.github/workflows/ci.yml`
- Root Cause: The round-2 fail-closed migration raised when academic, COPPA, directory, staff, or users relations were absent. The canonical production shape in `schema.production.sql` has lean `athlete_profiles` and `college_coaches`, and it lacks those composite relations, so apply aborted before the `college_coaches` email and office_phone split.
- Patch: Missing optional relations and columns emit NOTICE and return from that block only. Later REVOKEs are guarded. `college_coaches` protection still runs when that table exists. Rollback drops policies only when the relation exists. The gate starts a throwaway Postgres cluster, applies the lean and composite shapes, asserts anon cannot read coach email or office phone, and rehearses rollback. CI installs Postgres before that gate.
- Red Test: Lean production apply of the pre-patch migration exited 3 with `athlete_profiles academic columns missing; refusing to skip owner academic function`. `college_coaches` policy count was 0.
- Green Test: `npx tsx src/rlsPolicyTestSuite.ts` passed both shapes and both rollbacks. `npm run test:pre-commit` exited 0.
- Regression Guard: `test:rls-policy` executes the SQL. The orphan gate reruns that suite when the file is present.
- Residual Risk: Migration not applied live. Live Supabase grants and existing policies are UNVERIFIED. Table owner can still disable triggers. Column grants removed by the migration are not restored by rollback.
- Recurrence Count: 1
- Status: Active
- Audit: 2026-12-15, Jonathan approved round-3 fixes. Do not merge and do not apply live.

## [2026-12-15] RLS gate pinned Postgres bins to 15-17 while CI installed 18

- Category: supabase-rls
- Persona: qa
- File(s): `src/rlsPolicyTestSuite.ts`, `src/ciOrphanSuiteTest.ts`, `.github/workflows/ci.yml`
- Root Cause: `postgresBin` searched only `/usr/lib/postgresql/{15,16,17}/bin`. GitHub `ubuntu-latest` installed PostgreSQL 18, so `initdb` and `pg_ctl` were missed. Client `psql` on PATH still resolved, and the suite failed before executing SQL. The orphan gate printed only the last 800 characters, which started mid-sentence on a passing check name.
- Patch: Discover every numeric `/usr/lib/postgresql/<major>/bin`, prefer the newest major, and require `pg_isready`. CI lists and executes each installed `initdb`. The orphan gate prints `[FAIL]` lines from the RLS suite.
- Red Test: Commit `5049ff9` CI job `Pre-Commit & Statutory Compliance Gate` failed. Suite output: `[FAIL] throwaway Postgres binaries are present —   /usr/bin/psql`.
- Green Test: Local `npm run test:rls-policy` on PostgreSQL 16 after the discovery change. GitHub CI on the follow-up commit is the PostgreSQL 18 proof.
- Regression Guard: The suite requires `initdb`, `pg_ctl`, `psql`, and `pg_isready` from the newest installed server bindir. CI requires those binaries to be executable under each installed server bindir and prints `initdb --version`.
- Residual Risk: A runner with no versioned server bindir still depends on PATH. Migration is not applied live.
- Recurrence Count: 1
- Status: Active
- Audit: 2026-12-15, CI failure on PR #76. Do not merge and do not apply the migration live.

## [2026-12-15] Consent depth bypass, surviving write grants, and unrestored rollback

- Category: supabase-rls
- Persona: security
- File(s): `supabase/migrations/20261215010000_athlete_column_split_and_ingest_rls.sql`, `supabase/rollbacks/20261215010000_athlete_column_split_and_ingest_rls.rollback.sql`, `src/rlsPolicyTestSuite.ts`
- Root Cause: `fn_guard_contact_authorized` allowed any nested trigger because it checked `pg_trigger_depth() < 2`. Table-level REVOKE left column INSERT, UPDATE, and REFERENCES grants. `users_select_authenticated` used `USING (true)` and granted `role` and `guardian_id`. Anon received `athlete_profiles.user_id`. Athlete self-update had no scoped UPDATE policy. Rollback dropped directory policies and did not restore SELECT grants. The executed gate used `auth.uid()` NULL, anon-only queries, and any non-zero exit as denial.
- Patch: Consent and revocation set `gridiron.consent_write`. The table owner may change `contact_authorized` only at trigger depth 1. Column INSERT, UPDATE, and REFERENCES are revoked, then authenticated UPDATE is granted on scouting columns with a self policy. `user_id` is granted to authenticated only. Users reads are `id = auth.uid()`. Stray policies on the protected tables are dropped and rechecked. Rollback restores the read policies and SELECT grants. The suite sets `auth.uid()` from `request.jwt.claim.sub`, runs authenticated checks on both shapes, requires permission denied on anon denials, and reapplies the migration.
- Red Test: On commit `2bbe037`, the composite fixture plus a nested `AFTER UPDATE` trigger flipped `contact_authorized` to true and exited 0. `has_column_privilege('authenticated', 'athlete_profiles', 'user_id', 'SELECT')` was `t`. `users_select_authenticated` qual was the constant true.
- Green Test: Local `npm run test:rls-policy` on PostgreSQL 16 passed, including nested-trigger rejection, positive consent, athlete revocation, self-update, idempotent reapply, and rollback grant restore. `npx tsc --noEmit` exited 0.
- Regression Guard: `test:rls-policy` executes those checks on the lean and composite fixtures.
- Residual Risk: Live apply is unverified. `getAthleteProfileFull` selects `user_id`; an anonymous session cannot read that column after this migration. PostgreSQL 18 CI on the new head has not reported. Table owner can still disable the trigger.
- Recurrence Count: 1
- Status: Active
- Audit: 2026-12-15, Jonathan NACHO round-3 RLS revision. Do not merge. Do not apply live.

## [2026-12-15] Athlete ranking self-edit, wiped users update, and invented rollback grants

- Category: supabase-rls
- Persona: security
- File(s): `supabase/migrations/20261215010000_athlete_column_split_and_ingest_rls.sql`, `supabase/rollbacks/20261215010000_athlete_column_split_and_ingest_rls.rollback.sql`, `src/rlsPolicyTestSuite.ts`, `docs/live-supabase-ops.md`
- Root Cause: Athlete self-update granted `star_rating`, `position_tier`, and measurables. The later column wipe removed the users self-update grant, and `users_select_authenticated` stayed self-only, so `users!inner(first_name, last_name)` could not read another user. Rollback granted table SELECT on all five tables. The policy sweep matched names only and dropped restrictive policies.
- Patch: Self-update keeps identity columns and excludes ranking and measurables. Users name columns are readable to authenticated sessions. Own role comes from `users_own_authorization`. Users self-update is regranted after the wipe. The first apply snapshots prior grants and policies. Rollback restores that snapshot and refuses to invent table SELECT. The audit matches table, command, and permissive, and leaves restrictive policies.
- Red Test: On `aa96295`, the suite required an authenticated athlete to update own `star_rating`, and rollback granted table SELECT on the five tables.
- Green Test: `npx tsc --noEmit` exited 0. `npm run test:rls-policy` and `npm run test:ci-orphans` passed on PostgreSQL 16, including authenticated denials on lean and composite shapes and snapshot rollback.
- Regression Guard: `test:rls-policy`, also rerun by the orphan gate.
- Residual Risk: Live grants and a live rollback rehearsal are UNVERIFIED. Merging does not apply. The next operator `supabase db push` applies this migration. Do not merge until that apply is authorized.
- Recurrence Count: 1
- Status: Active
- Audit: 2026-12-15, Jonathan, NACHO round-4. Do not merge. Do not apply live.

## [2026-12-15] Rollback dropped guards before the snapshot check

- Category: supabase-rls
- Persona: security
- File(s): `supabase/migrations/20261215010000_athlete_column_split_and_ingest_rls.sql`, `supabase/rollbacks/20261215010000_athlete_column_split_and_ingest_rls.rollback.sql`, `src/rlsPolicyTestSuite.ts`, `src/components/AthleteProfileModal.tsx`, `docs/live-supabase-ops.md`
- Root Cause: Rollback dropped contact guards before it proved the snapshot existed. Policy restore quoted `PUBLIC`. Snapshot capture had no post-condition count. A stale snapshot could be reused after a partial rollback. Authenticated users name read was unscoped. The contact guard trusted a client-settable GUC. Revoking `users.role` left policy subqueries that selected that column. Lean `athlete_id` mismatch was a silent no-op. The anonymous profile modal fetched a dossier without a session.
- Patch: Rollback begins a transaction, refuses a missing snapshot, then drops guards. Restore emits `PUBLIC` and rejects snapshot expressions that are not restore-safe predicates. Snapshot capture asserts privilege and policy counts. Re-apply refuses a stale snapshot. Users name read is self or an athlete-linked user. Contact changes require the table owner or a privileged role. Policy text that selected `users.role` is rewritten to `users_own_authorization`. `athlete_assert_self` raises 42501. The modal asks an anonymous visitor to sign in.
- Red Test: At `09b82d0`, rollback dropped `trg_guard_contact_authorized` before the snapshot check, and `users_select_authenticated` used `USING (true)`.
- Green Test: `npx tsc --noEmit` exited 0. `npm run test:rls-policy` passed on PostgreSQL 16, including authenticated lean and composite checks, TO PUBLIC restore, missing-snapshot refusal, stale re-apply refusal, revoke 42501, and rollback rehearsal.
- Regression Guard: `test:rls-policy`.
- Residual Risk: Live apply and live rollback are UNVERIFIED. `schema.production.sql` lacks `contact_authorized`, so an apply to that shape aborts. Merging does not apply. Do not merge until apply is authorized.
- Recurrence Count: 1
- Status: Active
- Audit: 2026-12-15, Jonathan, NACHO round-5. Do not merge. Do not apply live.

## [2026-12-15] users.role rewrite missed deparsed policies and rollback was not an inverse
- Category: supabase-rls
- Persona: security
- File(s): `supabase/migrations/20261215010000_athlete_column_split_and_ingest_rls.sql`, `supabase/rollbacks/20261215010000_athlete_column_split_and_ingest_rls.rollback.sql`, `src/rlsPolicyTestSuite.ts`
- Root Cause: The rewrite replaced a canonical `users.role` string that deparse does not emit, dropped RESTRICTIVE on recreate, and the fixture never exercised the loop. Rollback dropped `users_own_authorization` while rewritten policies still depended on it and did not restore pre-existing functions. A completed-apply stale check blocked recovery after a half-apply. Lean self-update treated a foreign `athlete_id` as a silent zero-row update.
- Patch: Rewrite deparsed `users`, `users_1`, and enum-cast role predicates through `users_own_authorization`, preserving RESTRICTIVE. Snapshot and restore functions and triggers. Drop dependent policies before dropping created functions. Recover re-apply when the apply marker is incomplete. Lean update calls `athlete_self_update_allowed`, which raises.
- Red Test: The round-6 suite on `5159cae` failed 12 checks, including rewrite count 0, silent lean mismatch, missing apply marker, and recursion from the unrewritten users.role policy.
- Green Test: `npx tsc --noEmit` exited 0. `npm run test:rls-policy` and `npm run test:pre-commit` passed on PostgreSQL 16, including both schema shapes, authenticated checks, half-apply recovery, and rollback rehearsal.
- Regression Guard: `test:rls-policy`.
- Residual Risk: Live apply, live rollback, and PostgreSQL 18 CI are UNVERIFIED for this revision. MERGE NO. APPLY NO.
- Recurrence Count: 1
- Status: Active
- Audit: 2026-12-15, Jonathan, NACHO round-6. Do not merge. Do not apply live.

## [2026-12-15] users.role rewrite missed canonical shapes and rollback left dependent policies

- Category: supabase-rls
- Persona: security
- File(s): `supabase/migrations/20261215010000_athlete_column_split_and_ingest_rls.sql`, `supabase/rollbacks/20261215010000_athlete_column_split_and_ingest_rls.rollback.sql`, `src/rlsPolicyTestSuite.ts`
- Root Cause: The rewrite fixture covered a composite shape only. Canonical `schema.sql` deparse uses unaliased `FROM users` and `users.role = ANY (ARRAY[...])`. Alias capture could consume `WHERE`. Aliased `u.role` did not match. `IN` and `ANY` enum comparisons were not cast to text. A rewritten `TO PUBLIC` policy cannot execute `users_own_authorization`. The policy snapshot covered five tables while rewrite covered public policies that mention `users` or `.role`, so rollback dropped `users_own_authorization` while other rewritten policies still depended on it. Function restore executed snapshot text without requiring a `CREATE FUNCTION`. The migration was not one transaction. The apply marker could be set after deferred branches. Lean consent flip and revoke were silent zero-row updates.
- Patch: Wrap the migration in `BEGIN`/`COMMIT`. Rewrite aliases except SQL keywords, unaliased `FROM users`, `users_N.role`, and enum casts, including `ANY` arrays. Abort a rewritten `TO PUBLIC` policy and abort leftover users references. Snapshot policies on the five tables and every public policy whose predicate mentions `users` or `.role`. Drop current policies on those tables before function drops. Require function and trigger restore text to be `CREATE`. Set `applied` only after required functions exist and no leftover users.role policy remains. Raise when consent flip or revoke matches no athlete row. Rehearse rollback after a half-apply.
- Red Test: The round-7 suite on `deb7b27` was not the failing run. After the first patch, the suite failed 7 checks: lean rollback could not drop `athlete_self_update_allowed`, alias rewrite returned empty because the fixture policy was permissive and dropped, canonical leftover count was 8 because `FROM users` matched `users_own_authorization`, canonical rollback refused an empty privilege snapshot, and the `TO PUBLIC` abort did not fire because the seeded policy was dropped as stray.
- Green Test: `npx tsc --noEmit` exited 0. `npm run test:rls-policy` and `npm run test:pre-commit` passed on PostgreSQL 16, including canonical rewrite, `ANY` cast, schools `FROM users WHERE`, restrictive alias rewrite, `TO PUBLIC` abort, lean consent flip and revoke raises, half-apply rollback, and canonical rollback of the schools policy.
- Regression Guard: `test:rls-policy`.
- Residual Risk: Live apply, live rollback, and PostgreSQL 18 CI on this revision are UNVERIFIED. MERGE NO. APPLY NO.
- Recurrence Count: 1
- Status: Active
- Audit: 2026-12-15, Jonathan, NACHO round-7. Do not merge. Do not apply live.

## [2026-12-15] Rollback restored a policy subset and rewrite left JOIN users policies

- Category: supabase-rls
- Persona: security
- File(s): `supabase/migrations/20261215010000_athlete_column_split_and_ingest_rls.sql`, `supabase/rollbacks/20261215010000_athlete_column_split_and_ingest_rls.rollback.sql`, `src/rlsPolicyTestSuite.ts`
- Root Cause: Rollback dropped every policy on the snapshot tables and restored only the snapshot subset, so canonical `viewable` policies were not restored. The `.role` match captured `role_tier`. JOIN and comma-join `users` references could remain while `applied` became true. A rewritten policy granted `TO anon` could not execute `users_own_authorization`. Privilege snapshot keys omitted `grantor`. Snapshot `EXECUTE` used a blacklist. Consent flip and revoke referenced missing athlete id columns. The gate did not assert the full pre-apply policy inventory.
- Patch: Snapshot every public policy. Rollback drops current policies on the five hardened tables and every snapshotted table, restores the snapshot, and raises if a snapshotted policy name is missing. Role matches use a word boundary so `role_tier` stays. Rewrite covers `FROM` and `JOIN` user aliases and aborts comma-joins and leftover non-role alias columns. Rewritten policies grant `EXECUTE` on `users_own_authorization` to the roles they name. Privilege snapshot primary key includes `grantor`. Function restore requires `CREATE FUNCTION`. Consent flip and revoke use `EXECUTE` and require exactly one athlete match. The gate compares the canonical inventory before apply and after rollback, and evaluates officer school read and athlete school write denial.
- Red Test: The round-8 suite on `6768e77` was not the failing run. After the first patch, `npm run test:rls-policy` failed 10 checks: lean and composite consent flip and revoke referenced missing `user_id` or `athlete_id`, lean rollback could not drop `athlete_self_update_allowed`, and canonical rollback left migration policies `coaching_staff_public_read`, `college_coaches_public_read`, and `program_directory_public_read`.
- Green Test: `npx tsc --noEmit` exited 0. `npm run test:rls-policy` and `npm run test:pre-commit` passed on PostgreSQL 16, including JOIN rewrite, `role_tier` preservation, comma-join abort without `applied`, non-role alias abort, `TO anon` execute, consent flip and revoke raises, canonical officer read, athlete school write denial, and full canonical policy inventory restore.
- Regression Guard: `test:rls-policy`.
- Residual Risk: Dual-grantor privilege rows, a mixed-alias fixture, and a malicious snapshot `EXECUTE` fixture were not added. Live apply, live rollback, and PostgreSQL 18 CI on this revision are UNVERIFIED. MERGE NO. APPLY NO.
- Recurrence Count: 1
- Status: Active
- Audit: 2026-12-15, Jonathan, NACHO round-8. Do not merge. Do not apply live.

## [2026-12-15] Comma-join hang risk, auth.role false positive, consent multi-key

- Category: supabase-rls
- Persona: security
- File(s): `supabase/migrations/20261215010000_athlete_column_split_and_ingest_rls.sql`, `supabase/rollbacks/20261215010000_athlete_column_split_and_ingest_rls.rollback.sql`, `src/rlsPolicyTestSuite.ts`
- Root Cause: Alias rewrite could loop without progress on pathological shapes. Final leftover checks treated `auth.role` as a users.role remainder. Zero-grant schemas re-entered snapshot capture and PK-aborted. Consent flip preferred one column while both `athlete_id` and `user_id` could match different rows. `applied=true` could land with a deferred/dead consent trigger. Rollback dropped every policy on every snapshotted table. Function restore used a trailing-statement blacklist.
- Patch: Comma-join abort runs before the alias loop; iteration and no-progress guards abort hangs. Leftover checks strip `auth.role`. Snapshot capture keys off `apply_state` so zero-grant schemas capture once. Consent flip/revoke require exactly one matching key column. Parental consents require a live apply trigger before `applied=true`. Rollback drops hardened-table policies and snapshotted names only. Function restore whitelists a single CREATE FUNCTION.
- Red Test: After the first round-9 patch, keyword `WHERE` aborted unaliased `FROM users WHERE`, empty-policy lean rollback was refused as vacuous, and revoke miss text drifted.
- Green Test: `npm run test:rls-policy` and `npm run test:pre-commit` passed on PostgreSQL 16, including hanging comma-join timeout guard, auth.role apply, and both-column consent refusal.
- Regression Guard: `test:rls-policy`.
- Residual Risk: Live apply, live rollback, and CI on the new head are UNVERIFIED. MERGE NO. APPLY NO.
- Recurrence Count: 1
- Status: Active
- Audit: 2026-12-15, Jonathan, NACHO round-9. Do not merge. Do not apply live.

## [2026-12-15] Leftover .role, capture coupling, dual-key consent, consent-trigger rollback

- Category: supabase-rls
- Persona: security
- File(s): `supabase/migrations/20261215010000_athlete_column_split_and_ingest_rls.sql`, `supabase/rollbacks/20261215010000_athlete_column_split_and_ingest_rls.rollback.sql`, `src/rlsPolicyTestSuite.ts`
- Root Cause: Leftover detection missed alias `.role` / ONLY / quoted / other-schema forms and could still set `applied=true`. Table privilege capture lacked ON CONFLICT and dual-grantor ambiguity aborted late. Consent flip required exactly one key column, killing same-row dual-key COPPA. Rollback left migration-created consent trigger/function when absent from snapshots.
- Patch: Rewrite handles ONLY and quoted users; leftover gate catches alias/quoted `.role` and aborts other-schema users. Capture ON CONFLICT on table+column privileges, dual-grantor abort, privilege/apply_state coupling check. Consent matches exactly one distinct profile row across dual keys. Rollback drops unsnapshotted consent trigger and `fn_apply_parental_consent_authorization`.
- Red Test: Prior head refused same-row dual-key consent, left `u.role` leftovers undetectable by `(^|[^a-z_])\.role`, and did not drop consent apply objects on rollback.
- Green Test: `node --import tsx src/rlsPolicyTestSuite.ts` passed (ONLY rewrite, other-schema abort, dual-key same-row flip, cross-row refuse, canonical rollback).
- Regression Guard: `test:rls-policy`.
- Residual Risk: Whitelist beyond data bypass and gate shapes beyond canonical remain backlog below P0. MERGE NO. APPLY NO.
- Recurrence Count: 1
- Status: Active
- Audit: 2026-12-15, Jonathan, NACHO round-11. Do not merge. Do not apply live.

