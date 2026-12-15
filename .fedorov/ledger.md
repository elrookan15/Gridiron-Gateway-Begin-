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
| 2026-12-15 | SPA test-coach secrets + unlabeled fixture surfaces | security / ui-design-system | frontend | Active |
| 2026-12-15 | Crackable honesty digest and unconditional fixture labels | security / ui-design-system | frontend | Active |
| 2026-12-15 | CI honesty secret scan never ran | security | frontend | Active |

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

## [2026-12-15] SPA test-coach secrets + unlabeled fixture surfaces

- Category: security / ui-design-system
- Persona: frontend
- File(s): `src/components/AuthManager.tsx`, `src/components/DemoDataBanner.tsx`, fixture surfaces, `src/demoHonestyTestSuite.ts`
- Root Cause: Client bundle shipped fillable coach credentials, and mock surfaces used Live/Verified/Production copy while the demo banner scrolled away.
- Patch: Remove credential UI; sticky demo banner; demo-aware directory copy; FixtureHonestyBanner on unlabeled mock surfaces.
- Red Test: `npx tsx src/demoHonestyTestSuite.ts` failed on main before the patch (missing banner, credential panel present).
- Green Test: `npm run test:demo-honesty` passed after the patch.
- Regression Guard: `test:demo-honesty` in CI and pre-commit.
- Residual Risk: Gateway Hub dossier copy and coach-board demo labels were not rewritten in this slice. Hosted Auth still may contain old coach users until an operator rotates them. UNVERIFIED.
- Recurrence Count: 2
- Status: Active

## [2026-12-15] Repo-wide password dump and unlabeled dossier export

- Category: security / ui-design-system
- Persona: frontend
- File(s): `gridiron_latest_code.txt`, `src/demoHonestyTestSuite.ts`, dossier and fixture surfaces
- Root Cause: PR 74 removed AuthManager secrets but left the password in the tracked source dump, and the honesty gate only read a fixed file list. Hub copy/print and the standalone dossier still said Verified/Official.
- Patch: Delete the dump, ignore it, grep every tracked file for the retired password, label reachable fixture surfaces, and rewrite dossier export/print copy as fixture data.
- Red Test: `npx tsx src/demoHonestyTestSuite.ts` failed 22 checks, including the tracked dump and unlabeled dossier.
- Green Test: `npx tsx src/demoHonestyTestSuite.ts` passed after dossier, social, endorsement, timeline, and hub print labels; `npx tsc --noEmit` and `npm run test:pre-commit` exited 0.
- Regression Guard: demo honesty suite scans `git ls-files` and the mounted fixture surfaces.
- Residual Risk: The password remains in git history. Rotation and deletion of hosted coach accounts are Jonathan-side and UNVERIFIED. History rewrite was not performed.
- Recurrence Count: 1
- Status: Active

## [2026-12-15] Honesty gate stored the retired password and skipped dist

- Category: security
- Persona: frontend
- File(s): `src/demoHonestyTestSuite.ts`, `src/components/AthleteProfileCard.tsx`, `AthleteProfileModal.tsx`, `MultiTenantRoleSelector.tsx`, `RoundBlockTradeEscrowModule.tsx`, `EndorsementSection.tsx`, `.github/workflows/ci.yml`
- Root Cause: The honesty suite rebuilt the retired coach password from fragments and skipped itself. Files over 2MB were skipped, `dist` was not scanned, and print/modal/persona/escrow surfaces still used Verified copy. Endorsements marked themselves verified.
- Patch: Detect the secret by SHA-256 window and by hashing concatenated string literals. Scan every tracked file and the built bundle. Label the print footer and the previously missed fixture surfaces. Client-created endorsements stay unverified.
- Red Test: A stale `dist/assets/index-vLFhEMu_.js` failed the new gate with two digest window hits. The previous suite did not scan `dist`.
- Green Test: After `npm run build`, `HONESTY_REQUIRE_DIST=1 npx tsx src/demoHonestyTestSuite.ts` and `npx tsc --noEmit` exited 0.
- Regression Guard: CI reruns the honesty suite after the production build with `HONESTY_REQUIRE_DIST=1`.
- Residual Risk: The password remains in git history. Rotation and hosted-account deletion stay Jonathan-side UNVERIFIED.
- Recurrence Count: 1
- Status: Active

## [2026-12-15] Crackable honesty digest and unconditional fixture labels

- Category: security / ui-design-system
- Persona: frontend
- File(s): `src/demoHonestyTestSuite.ts`, `src/data/mockData.ts`, `src/components/AthleteProfileModal.tsx`, `src/components/SocialMediaShowcase.tsx`
- Root Cause: Seed endorsements and social posts were `verified: true` under copy that said they were not verified. The profile modal labeled live Supabase dossier rows as fixture data. The honesty gate stored an unsalted SHA-256 plus secret length, which is an offline cracking oracle while hosted rotation is unverified, and the fragment join only hashed concatenations of a fixed length.
- Patch: Seed rows and new social posts stay unverified, and the verified mark renders only when `post.verified`. Fixture modal copy renders only when `isDemoMode()`. The digest, length, and hash window are removed. Byte detection runs only when `HONESTY_RETIRED_SECRET` is supplied, and the scan normalizes escapes, adjacent literals, base64, char codes, and reversed text.
- Red Test: With a probe secret, raw, split-literal, unicode-escape, base64, `fromCharCode`, and reversed reconstructions each failed the suite. `HONESTY_REQUIRE_SECRET_SCAN=1` without the env secret failed closed.
- Green Test: `npm run test:demo-honesty`, `HONESTY_REQUIRE_DIST=1 npm run test:demo-honesty`, `npm run lint`, and `npm run test:pre-commit` exited 0. The probe secret absent from the tree passed the operator scan.
- Regression Guard: Honesty suite checks seed `verified: true`, demo-gated modal labels, and absence of a stored digest. Dist scan remains in CI.
- Residual Risk: GitHub Actions does not currently supply `HONESTY_RETIRED_SECRET`, so CI does not byte-scan for the retired password. Hosted account rotation is UNVERIFIED. `getAthleteProfileFull` still has no demo fixture branch, so the modal body was not renderable without Supabase in this environment.
- Recurrence Count: 1
- Status: Active
- Audit: 2026-12-15, Jonathan, round-3 honesty fixes. Do not merge.

## [2026-12-15] CI honesty secret scan never ran

- Category: security
- Persona: frontend
- File(s): `.github/workflows/ci.yml`, `src/demoHonestyTestSuite.ts`, `scripts/honestySecretScanRedTest.ts`, `src/components/AthleteProfileModal.tsx`, `src/services/schoolsApi.ts`, `src/types.ts`, `src/components/RoundBlockTradeEscrowModule.tsx`
- Root Cause: CI never supplied `HONESTY_RETIRED_SECRET` or `HONESTY_REQUIRE_SECRET_SCAN=1`. With the secret unset, tracked hits stayed empty and `distHits` was hardcoded to `[]`, so both secret checks passed without scanning. The modal labeled rows from `isDemoMode()` while `getAthleteProfileFull` always reads Supabase. Literal joins stopped at 12 fragments, and comment, hex, and base64url reconstructions were not joined.
- Patch: CI references `secrets.HONESTY_RETIRED_SECRET` and requires the scan. A missing secret fails closed. An unset local scan prints SKIP instead of PASS. The modal labels from `AthleteFullProfile.provenance`. RoundBlock toasts say the action stayed local. The scan joins every literal, comment body, hex token, and base64url token.
- Red Test: `HONESTY_REQUIRE_SECRET_SCAN=1` without the secret failed. `npm run test:honesty-secret-red` without the secret failed. With the history-recovered retired value, raw, 13-literal, base64url, hex, and comment-fragment fixtures each made the suite exit non-zero.
- Green Test: With that value, `HONESTY_REQUIRE_SECRET_SCAN=1 npm run test:demo-honesty` exited 0. Unset local `npm run test:demo-honesty` exited 0 and printed SKIP for both secret scans. `npx tsc --noEmit` exited 0.
- Regression Guard: CI runs the required scan, the red test, and the post-build dist scan.
- Residual Risk: Whether the GitHub Actions secret is configured is unverified; `gh secret list` failed. Hosted password rotation is unverified. The scan does not execute source, decrypt ciphertext, or follow network fetches.
- Recurrence Count: 1
- Status: Active
- Audit: 2026-12-15, Jonathan, NACHO round-3 review. Do not merge.
