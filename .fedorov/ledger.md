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
| 2026-12-15 | SPA callers lacked a user JWT for Express | security | integration | Active |
| 2026-12-15 | Express JWT gate had no route authorization | security | integration | Active |
| 2026-12-15 | Express authz left consent, aliases, sockets, and tenant lists open | security | integration | Active |
| 2026-12-15 | Messaging, sockets, and audit still trusted client tenant claims | security | integration | Active |
| 2026-12-15 | Express tenant reads and writes crossed schools | security | integration | Active |
| 2026-12-15 | Express escrow, clearance, and tenant claims failed open | security | integration | Active |
| 2026-12-15 | CSV rewrite, RAM escrow, and forgeable clearance attribution | security | integration | Active |
| 2026-12-15 | Webhook claim, escrow audit, CSV artifact, and consent binding failed open | security | integration | Active |
| 2026-12-15 | Webhook success recorded unapplied Stripe events and consent revoke crossed schools | security | integration | Active |
| 2026-12-15 | Claim without lease, Date.now campaign ids, and fixture-dead messaging | security | integration | Active |
| 2026-12-15 | Schools locks ignored, FBS-only periods, unbound transfer.created | security | integration | Active |
| 2026-12-15 | CSV schools self-lock, lock-id bypass, stale consent age, unfunded transfer terminal | security | integration | Active |
| 2026-12-15 | Transient release-gate terminalized transfer.created | security | integration | Active |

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

## [2026-12-15] SPA callers lacked a user JWT for Express

- Category: security
- Persona: integration
- File(s): `src/serverSecurity.ts`, `src/lib/supabaseJwt.ts`, `src/lib/spaApiAuth.ts`, `server.ts`, SPA `/api` callers
- Root Cause: Express required a shared bearer in production, and the SPA never sent it. Laser UI posted the device webhook. BioScan opened the socket with no user token.
- Patch: Verify Supabase user JWT with `auth.getUser`. SPA sends the session access token. Laser UI posts a JWT route. BioScan sends the user JWT as a WebSocket protocol. Device webhook stays secret-gated.
- Red Test: `npx tsx src/spaExpressAuthTestSuite.ts` failed before the patch.
- Green Test: suite passed; production probe on port 3010 returned 401 without a bearer and 401 for an invalid JWT.
- Regression Guard: `test:spa-express-auth` in CI.
- Residual Risk: Live `auth.getUser` against the hosted project is UNVERIFIED. Demo mode has no JWT, so production-like auth rejects demo Express calls.
- Recurrence Count: 1
- Status: Active

## [2026-12-15] Express JWT gate had no route authorization

- Category: security
- Persona: integration
- File(s): `src/apiAuthorization.ts`, `src/serverSecurity.ts`, `server.ts`, `src/spaExpressAuthzTestSuite.ts`
- Root Cause: Any verified JWT, including ATHLETE_RECRUIT, passed `requireApiAuth`. Only CSV import checked a role. There was no tenant bind, Sidearm URLs were fetched as supplied, async auth rejections were unhandled, and unset NODE_ENV opened the API when secrets were missing. The ops token skipped the CSV role gate because it set no role.
- Patch: Default-deny route policy with role and school_id checks. Ops token is limited to ingest routes. Sidearm fetches require public https hosts and refuse redirects. NODE_ENV fails closed unless development or test. Auth middleware forwards async errors. CSV accepts the ops token after that gate.
- Red Test: On 651f249, unset NODE_ENV with no secrets called next, and an ATHLETE_RECRUIT JWT also called next.
- Green Test: `npx tsx src/spaExpressAuthzTestSuite.ts` passed role, tenant, ops, SSRF, NODE_ENV, and async-rejection checks. `npm run test:spa-express-auth` and `npx tsc --noEmit` exited 0. Production server on port 3015 returned 200 for `/api/health` and 503 for unauthenticated scrape, escrow release, and unknown routes when auth secrets were unset.
- Regression Guard: `test:spa-express-auth` now runs the authz suite in CI.
- Residual Risk: Live hosted JWTs and school_id claims are UNVERIFIED. Seeded escrow campaigns without schoolId cannot be released. HTTP role denial with a real user token was not exercised.
- Recurrence Count: 1
- Status: Active

## [2026-12-15] Express authz left consent, aliases, sockets, and tenant lists open

- Category: security
- Persona: integration
- File(s): `src/apiAuthorization.ts`, `src/serverSecurity.ts`, `src/lib/supabaseJwt.ts`, `server.ts`, `src/spaExpressAuthzTestSuite.ts`
- Root Cause: Any athlete could read every parent-consent row and stamp verified consent. A matching `schoolId` hid a spoofed `school_id`. BioScan accepted any verified user, stayed open without a token outside production, and logged `?jwt=`. Auth ran before any rate limit, and `getUser` had no timeout. Omitting `schoolId` skipped the tenant check, and the campaign list returned every tenant.
- Patch: Athletes read only their own consent rows and can record only pending consent. Every identity alias must match the JWT, then handlers receive the JWT identity. BioScan uses the same verified role check, rejects query tokens, and logs the path only. A pre-auth limiter and a 4s verifier timeout fail closed. Campaign lists keep only the caller school.
- Red Test: Before the patch, a coach body with `schoolId` cfbd-1 and `school_id` cfbd-9 was allowed, and an athlete GET of parent consent was allowed with no self filter.
- Green Test: `npx tsx src/spaExpressAuthzTestSuite.ts` passed alias, consent filter, campaign scope, websocket, rate-limit, and verifier-timeout checks.
- Regression Guard: `test:spa-express-auth`.
- Residual Risk: Live JWTs and `school_id` claims remain UNVERIFIED. Campaign rows without `schoolId` are omitted from the tenant list.
- Recurrence Count: 1
- Status: Active

## [2026-12-15] Messaging, sockets, and audit still trusted client tenant claims

- Category: security
- Persona: integration
- File(s): `server.ts`, `src/apiAuthorization.ts`, `src/serverSecurity.ts`, `src/complianceEngine.ts`, `src/lib/escrowPersist.ts`, `src/spaExpressAuthzTestSuite.ts`
- Root Cause: BioScan broadcast every athlete update to every socket. Messaging clearance trusted body age, consent, and evalDate. Role aliases skipped the athlete pending-consent path. Athlete school scope was skipped. Escrow release stored a body officer id. Audit lists returned every tenant. Postgres escrow rows dropped `schoolId`.
- Patch: Scope telemetry by subscribed athlete and school. Messaging reads consent and officer-attested age from the server consent store and uses the server clock. Normalize roles at the auth boundary. Bind athlete school and coach. Reject a forged officer id. Filter audit and escrow audit by JWT school. Persist `school_id` on escrow rows. Rate-limit socket messages.
- Red Test: Before the patch, athlete alias consent reads, athlete school spoof, missing athlete school, and cross-school BioScan upgrade all failed the new authz asserts. Suite exit 1, 5 failures.
- Green Test: `npm run test:spa-express-auth` after the patch.
- Regression Guard: `test:spa-express-auth` in CI and pre-commit step 18.
- Residual Risk: Live JWT school claims, hosted consent rows, and the escrow `school_id` migration are UNVERIFIED and were not applied. Staff BioScan upgrade fails closed until an athlete JWT or consent record maps that athlete to a school. Messaging stays blocked until a compliance officer attests age.
- Recurrence Count: 1
- Status: Active

## [2026-12-15] Express tenant reads and writes crossed schools

- Category: security
- Persona: integration
- File(s): `server.ts`, `src/apiAuthorization.ts`, `src/serverSecurity.ts`, `src/lib/parentConsentPersist.ts`, `supabase/migrations/20261215030000_parent_consent_attestations.sql`, `src/spaExpressAuthzTestSuite.ts`
- Root Cause: Any staff JWT could read any athlete telemetry. A compliance officer could attest any athlete, and messaging facts ignored school, scope, revocation, and expiry. Consent stayed in RAM. CSV import upserted arbitrary programs over trusted rows. Directory snapshot returned every coach email and phone. Laser posts, clearance coach ids, escrow milestone ids, body parsing order, limiter maps, websocket fan-in, fabricated socket telemetry, and empty coach directories were also unchecked.
- Patch: Scope telemetry, consent writes, CSV rows, and directory snapshots to the caller tenant. Redact snapshot contacts. Messaging facts require matching school, messaging scope, and an unexpired unrevoked record. Persist attestations through the service role when configured. Production consent writes fail closed if persist fails. Release only the pending milestone and read the same campaign source as the list route. Parse JSON after the pre-auth limiter. Cap limiter maps and websocket clients. Stop fabricating socket telemetry.
- Red Test: Before the patch, `POSITION_COACH` `cfbd-1` was authorized to `GET /api/v1/bioscan/telemetry/athlete-9`, and `messagingFactsFromServer` returned `hasParentalConsent: true` for a `cfbd-9` verified record.
- Green Test: `npx tsc --noEmit` exited 0. `npm run test:spa-express-auth` passed, including the new tenant, consent, CSV, snapshot, milestone, and handler checks.
- Regression Guard: `test:spa-express-auth` in CI.
- Residual Risk: The attestation migration was not applied. Hosted service-role persist, live JWT school claims, and production consent writes are UNVERIFIED.
- Recurrence Count: 1
- Status: Active
- Audit: 2026-12-15, Jonathan, NACHO round-3 review. Do not merge. Do not apply live.

## [2026-12-15] Express escrow, clearance, and tenant claims failed open

- Category: security
- Persona: integration
- File(s): `server.ts`, `src/apiAuthorization.ts`, `src/serverSecurity.ts`, `src/lib/escrowPersist.ts`, `src/lib/athleteSchoolPersist.ts`, `src/lib/supabaseJwt.ts`, `supabase/migrations/20261215030000_parent_consent_attestations.sql`, `docs/live-supabase-ops.md`, `src/spaExpressAuthzTestSuite.ts`
- Root Cause: Escrow release accepted any non-RELEASED status, had no compare-and-set, and returned 200 when persist failed. An empty coach directory allowed any clearance coach id, and officers could omit a bound coach id. Athlete school bindings lived only in RAM. Laser posts trusted any athlete name and listed every tenant. Websocket upgrades were uncapped until verification finished. Limiter eviction dropped live keys. BioScan broadcast substituted invented speed and load. CSV ids and bare school digits did not match live claims.
- Patch: Release only FUNDED rows with held cents, claim the row with `escrow_status = FUNDED` and `held_cents > 0`, and return 503 or 409 instead of RELEASED when persist fails. Clearance requires a directory row that binds the coach to the caller school. Persist athlete school bindings. Scope laser lists to the caller school. Cap pending websocket upgrades. Keep in-window limiter keys. Broadcast stored telemetry, including zero. Normalize bare CFBD digits and rewrite tenant CSV rows onto the caller school.
- Red Test: Pre-patch `clearanceCoachAllowed` returned true when the school had no directory coaches. `releaseMilestoneAllowed` accepted `AWAITING_FUNDING`. `server.ts` at `af9a282` broadcast `maxVelocity || 22.8` and capped only `ACTIVE_WS_CLIENTS`.
- Green Test: `npx tsc --noEmit` exited 0. `npm run test:spa-express-auth` passed, including clearance fail-closed, FUNDED milestone, escrow persist checks, pending upgrade cap, stored telemetry, laser school filter, CSV tenant rewrite, limiter cap, and migrate-before-deploy runbook.
- Regression Guard: `test:spa-express-auth` in CI.
- Residual Risk: `20261215030000_parent_consent_attestations.sql` was not applied. Hosted CAS, live JWT `school_id` values, and production consent 503 before migration are UNVERIFIED. Merge does not apply the migration. Deploying Express before an operator applies it leaves production consent writes unavailable.
- Recurrence Count: 1
- Status: Active
- Audit: 2026-12-15, Jonathan, NACHO round-4. Do not merge. Do not apply live.

## [2026-12-15] CSV rewrite, RAM escrow, and forgeable clearance attribution

- Category: security
- Persona: integration
- File(s): `server.ts`, `src/apiAuthorization.ts`, `src/serverSecurity.ts`, `src/lib/directoryPersist.ts`, `src/lib/escrowPersist.ts`, `src/lib/telemetryPersist.ts`, `supabase/migrations/20261215030000_parent_consent_attestations.sql`, `src/spaExpressBehaviorTestSuite.ts`, `docs/live-supabase-ops.md`
- Root Cause: CSV import rewrote foreign program ids onto the caller tenant. Coach ids were global slugs, and invented CSV coaches were upserted into publicly readable `college_coaches`. Trusted locks, escrow funding, webhook dedupe, and audit rows lived in RAM. Escrow create returned 201 when persist failed. A missing `NODE_ENV` synthesized RELEASED. Clearance accepted a body coach id that was not the JWT user. Laser rows were not bound to athlete and school.
- Patch: Reject foreign CSV rows. Namespace coach ids to the caller tenant. Persist trusted locks and stop publishing CSV coaches. Fail escrow create, release, and webhook when persist fails. Dedupe Stripe events, refuse to re-fund RELEASED, and include held cents, amount, clearinghouse, Stripe verification, and school in the release claim. Remove the synthetic RELEASED path. Bind coach clearance to the JWT user. Persist laser athlete and school. Bind consent after the athlete school is stored. Ignore untrusted proxy headers. Label fixture BioScan telemetry.
- Red Test: At `d6b64f0`, `csvImportDecision` accepted a rewritten foreign row, `namespaceCsvCoachId` did not exist, and escrow create pushed a RAM campaign after a failed persist.
- Green Test: `npx tsc --noEmit` exited 0. `npm run test:spa-express-auth` passed, including the in-process HTTP checks for foreign CSV 403, unpublished invented coach, escrow 503, webhook refusal, and forged clearance coach id.
- Regression Guard: `test:spa-express-auth` in CI, including `spaExpressBehaviorTestSuite.ts`.
- Residual Risk: `20261215030000_parent_consent_attestations.sql` was not applied. Hosted persist, live JWT claims, and Stripe signature replay are UNVERIFIED. Several authz checks still read source text.
- Recurrence Count: 1
- Status: Active
- Audit: 2026-12-15, Jonathan, NACHO round-5. Do not merge. Do not apply live.

## [2026-12-15] Webhook claim, escrow audit, CSV artifact, and consent binding failed open
- Category: security
- Persona: integration
- File(s): `server.ts`, `src/lib/escrowPersist.ts`, `src/lib/directoryPersist.ts`, `src/schoolsCsvImport.ts`, `src/apiAuthorization.ts`, `supabase/migrations/20261215030000_parent_consent_attestations.sql`
- Root Cause: Stripe events were claimed before apply, escrow audit committed after release, CSV wrote coach PII before authorization, trusted locks and CSV coaches fell back to RAM, consent could first-claim an unbound athlete, and revocation did not clear an earlier verified row.
- Patch: Record the Stripe event only after apply. Refuse a non-RELEASED overwrite of RELEASED. Commit release and audit in `rallysafe_release_with_audit`. Authorize CSV before any artifact. Fail closed and backfill trusted locks. Bind only non-CSV directory coaches. Insert-only athlete school claims. Revoke route and revocation wins over an earlier verified row.
- Red Test: The round-6 behavior suite on `f77e734` failed 4 checks: CSV returned 403 instead of fail-closed lock unavailability, the rejected CSV wrote coach contact fields to disk, the audit endpoint returned RAM campaigns, and an officer consent write returned 200 for an unbound athlete. The webhook retry check passed on that head because the event store was unread without a service role; claim-before-apply under a live store was not reproduced.
- Green Test: `npx tsc --noEmit` exited 0. `npm run test:spa-express-auth` and `npm run test:pre-commit` passed. Behavior checks covered webhook retry after 503, CSV fail-closed without locks, no pre-auth PII artifact, audit 503 without RAM, laser badge not minted, officer unbound consent 403, and unbound message 403.
- Regression Guard: `src/spaExpressBehaviorTestSuite.ts`.
- Residual Risk: Live Postgres CAS, transactional release, and hosted Stripe retries are UNVERIFIED. The consent migration was not applied. Websocket second-verification cap was not exercised with a live socket. Several authz checks still read source text.
- Recurrence Count: 1
- Status: Active
- Audit: 2026-12-15, Jonathan, NACHO round-6. Do not merge. Do not apply live.

## [2026-12-15] Webhook success recorded unapplied Stripe events and consent revoke crossed schools

- Category: security
- Persona: integration
- File(s): `server.ts`, `src/serverSecurity.ts`, `src/lib/escrowPersist.ts`, `src/lib/directoryPersist.ts`, `src/lib/parentConsentPersist.ts`, `src/apiAuthorization.ts`, `src/components/CombineLaserApiModule.tsx`, `supabase/migrations/20261215030000_parent_consent_attestations.sql`, `src/stripeWebhookPostgresTestSuite.ts`
- Root Cause: Stripe webhook verification HMAC'd re-serialized JSON. A funding or milestone event with no campaign could still be recorded, which made Stripe retries a no-op. Duplicate deliveries had no applying claim. Whole-row escrow writes could regress clearinghouse, disbursed, and amount. Consent revocation was not school-scoped, a zero-row revoke returned success, and `consent_${Date.now()}` could collide and un-revoke. Staff `coach_id` was not bound to the JWT user. Lock backfill returned early when any lock existed and treated an unreadable source as missing. The SPA laser row hard-labeled the reading verified. Consent persist fell back to an attestation school after a missing binding. The consent migration omitted `service_role` grants.
- Patch: Verify Stripe `t=,v1=` over `timestamp.rawBody`. Claim the event as `applying` and mark `applied` only after a successful apply. Refuse amount or currency mismatch. Update milestone and funding under `row_version`, without rewriting clearinghouse, disbursed, or amount. Scope revoke and messaging facts to the caller school, return 409 on a zero-row revoke, and mint `consent_` UUIDs. Bind staff `coach_id` to `gatewayUserId` and require a bound recipient school. Backfill missing trusted locks and fail closed when the directory source is unreadable. Render the server badge. Remove the attestation-school fallback. Grant `service_role` on the consent, lock, event, audit, and escrow tables and on `rallysafe_release_with_audit`.
- Red Test: Round-6 head `84301e3` recorded webhook success before a campaign apply, verified HMAC without the raw Stripe body, and used `consent_${Date.now()}`. Those checks were source observations on that head. The new Postgres suite was not run against the old code.
- Green Test: `npx tsc --noEmit` exited 0. `npm run test:stripe-webhook`, `npm run test:spa-express-auth`, and `npm run test:pre-commit` passed. The Postgres suite covered `service_role` grants, amount-mismatch no-op, concurrent claim rejection, versioned funding that preserved clearinghouse, disbursed, and amount, stale version no-op, and no applied row for a missing no-campaign event id.
- Regression Guard: `test:stripe-webhook`, including `src/stripeWebhookPostgresTestSuite.ts`, and `test:spa-express-auth`.
- Residual Risk: The Postgres suite exercises SQL claim and versioned update, not the Express handler against PostgREST. Hosted Stripe retries, live consent revoke row counts, and live migration apply are UNVERIFIED. Merge does not apply. Do not merge.
- Recurrence Count: 1
- Status: Active
- Audit: 2026-12-15, Jonathan, NACHO round-7. Do not merge. Do not apply live.

## [2026-12-15] Claim without lease, Date.now campaign ids, and fixture-dead messaging

- Category: security
- Persona: integration
- File(s): `server.ts`, `src/lib/escrowPersist.ts`, `src/lib/directoryPersist.ts`, `src/lib/parentConsentPersist.ts`, `src/apiAuthorization.ts`, `src/complianceEngine.ts`, `src/stripeWebhookPostgresTestSuite.ts`, `scripts/runAllPreCommitChecks.ts`, `supabase/migrations/20261215030000_parent_consent_attestations.sql`
- Root Cause: A Stripe claim had no lease, so a crash or swallowed release left `applying` and later deliveries returned 409. Campaign ids were `cmp_${Date.now()}` and persist adopted an existing `row_version`, so a same-millisecond write could hijack a funded campaign. Messaging looked up fixture coach and recruit maps, so a real officer id failed closed. Lock backfill returned when `program_directory` was missing or empty even if `schools` was populated. Amount checks ignored `payment_status`, `amount_received`, and `livemode`. Consent revoke used exact school strings. Messaging consent ordering treated a missing timestamp as later than an earlier revoke. Campaign lists stopped at the first page, so a later campaign lookup returned 503. The Postgres suite exercised SQL mimics, and pre-commit did not require that suite.
- Patch: Claim inserts a 30-second lease and token. An unexpired lease stays in flight. An expired or null lease is reclaimed. Release requires the lease token and surfaces a lost release. Campaign ids are UUIDs. An existing row requires an integer `rowVersion`. A verified actor stands in only when coach and recruit ids match the JWT identity. Lock backfill reads populated `schools` when `program_directory` has no trusted rows and fails closed if locks still cannot be produced. Webhook funding checks amount, `amount_received`, `payment_status`, and `livemode`. Consent persist and revoke compare normalized school claims. An unparsable school timestamp lets any school-scoped revoke win. Lists page past the default 1000-row limit. The Postgres suite starts the Express handler against throwaway Postgres through a local REST subset. `test:pre-commit` step 14 runs that suite.
- Red Test: Round-7 head `e578305` had no lease columns, minted `cmp_${Date.now()}`, adopted a missing campaign version, and looked up `COACHES_DB` for message actors. Those are source observations on that head. The new handler suite was not executed against the old code.
- Green Test: `npx tsc --noEmit` exited 0. `npm run test:stripe-webhook`, `npm run test:spa-express-auth`, and `npm run test:pre-commit` passed. The handler suite covered signed funding and applied claim, replay, `amount_received` mismatch with claim release, unpaid checkout, expired lease reclaim, live lease 409, a campaign beyond the first page, and version refusal.
- Regression Guard: `test:stripe-webhook` and `test:spa-express-auth` inside `test:pre-commit`.
- Residual Risk: The handler suite uses a local REST subset, not hosted PostgREST. Hosted Stripe retries, live consent revoke row counts, live migration apply, and PostgreSQL 18 CI on this revision are UNVERIFIED. Merge does not apply. Do not merge.
- Recurrence Count: 1
- Status: Active
- Audit: 2026-12-15, Jonathan, NACHO round-8. Do not merge. Do not apply live.

## [2026-12-15] Schools locks ignored, FBS-only periods, unbound transfer.created

- Category: security
- Persona: integration
- File(s): `src/apiAuthorization.ts`, `src/lib/directoryPersist.ts`, `src/complianceEngine.ts`, `server.ts`, `src/stripeWebhookPostgresTestSuite.ts`, `src/spaExpressAuthzTestSuite.ts`
- Root Cause: Schools-table lock backfill wrote `data_source=schools` but CSV import only trusted `cfbd`/`sidearm_scrape`. Recruiting periods covered FBS only through 2026-12-20. `fetchSchoolDivision` dropped DII/DIII/JUCO/PREP. `transfer.created` shared the milestone path without the RallySafe release gate. Amount mismatches returned 409 (Stripe-retryable). Same-ms consent revoke lost to array order. The local REST adapter ran as the superuser and ignored role grants.
- Patch: Shared `isTrustedDirectoryLockSource` includes `schools`. Period seeds cover FBS/FCS/DII/DIII/NAIA/JUCO contact and post-window dead periods. Division mapping uses `tierToCollegeDivision`. `transfer.created` binds `canReleaseNilEscrow`. Terminal declines mark applied and return 200; retryable failures release and return 503. Consent same-ms tie-break prefers revoke. Adapter `SET LOCAL ROLE` from the apikey.
- Red Test: Round-8 head `a0898cf` ignored schools locks, had FBS-only periods ending 2026-12-20, and treated amount mismatch as 409. Those are source observations.
- Green Test: `npx tsc --noEmit`, `npm run test:stripe-webhook`, `npm run test:spa-express-auth`, and `npm run test:pre-commit` passed.
- Regression Guard: `test:stripe-webhook` and `test:spa-express-auth` inside `test:pre-commit`.
- Residual Risk: Hosted PostgREST grant fidelity, live Stripe terminal classification, live transfer portal rows, and live migration apply remain UNVERIFIED. Do not merge.
- Recurrence Count: 1
- Status: Active
- Audit: 2026-12-15, Jonathan, NACHO round-9. Do not merge. Do not apply live.

## [2026-12-15] CSV schools self-lock, lock-id bypass, stale consent age, unfunded transfer terminal

- Category: security
- Persona: integration
- File(s): `src/apiAuthorization.ts`, `src/lib/directoryPersist.ts`, `server.ts`, `src/spaExpressAuthzTestSuite.ts`, `src/stripeWebhookPostgresTestSuite.ts`
- Root Cause: First CSV/schools backfill minted `data_source=schools` hard locks so same-tenant corrective re-import was rejected forever. Trusted lock membership compared raw ids (`123` vs `cfbd-123`). Messaging age scanned older school rows, so a stale RAM age-18 defeated a later persisted minor attestation. `transfer.created` treated `AWAITING_FUNDING` as passable and terminalized unfunded deliveries.
- Patch: Hard CSV locks are only `cfbd`/`cfbd_api`/`sidearm_scrape`. Schools backfill no longer mints locks. Lock checks canonicalize via `normalizeSchoolClaim`. Consent age/consent come only from the latest school-scoped row; incomplete multi-row timestamps fail closed. `transfer.created` requires `FUNDED` and returns 503/retryable when unfunded.
- Red Test: Prior head treated schools locks as TRUSTED_DIRECTORY_LOCKED, missed bare/cfbd id aliasing, and could pick a stale adult age. Unfunded transfer could mark applied.
- Green Test: `node --import tsx src/spaExpressAuthzTestSuite.ts` and `src/stripeWebhookPostgresTestSuite.ts` passed (schools self-lock corrective ok, canonicalize lock, latest age, unfunded transfer 503).
- Regression Guard: spa-express-authz + stripe webhook postgres suites.
- Residual Risk: Hosted PostgREST fidelity, officer actor, period calendar, PREP 403, terminal audit, async payment remain backlog below P0. Do not merge. Do not apply live.
- Recurrence Count: 1
- Status: Active
- Audit: 2026-12-15, Jonathan, NACHO round-11. Do not merge. Do not apply live.

## [2026-12-15] Transient release-gate terminalized transfer.created

- Category: security
- Persona: integration
- File(s): `server.ts`, `src/lib/rallySafeReleaseGate.ts`, `src/stripeWebhookPostgresTestSuite.ts`, `src/rallySafeClearinghouseTestSuite.ts`
- Root Cause: `transfer.created` called `finishTerminal` for every `canReleaseNilEscrow` refusal, so CSC_PENDING/CSC_FLAGGED/TRANSFER_PORTAL_LOCK marked the Stripe event applied (HTTP 200). Stripe never redelivered; a later clear left REPLAY_IGNORED and the milestone proof was lost.
- Patch: `isTransientReleaseGateCode` routes CSC/portal (and CSC_NOT_CLEARED) refusals through `failRetryable`. Explicit terminal states (wrong plane, already released) still `finishTerminal`.
- Red Test: Portal-locked FUNDED campaign returned 200/`applied`; clearing the lock and resending was REPLAY_IGNORED with milestone still false.
- Green Test: `stripeWebhookPostgresTestSuite` — transient portal 503 not applied → clear → same event applies once → replay REPLAY_IGNORED; wrong-plane terminal stays terminal after plane clears.
- Regression Guard: `test:stripe-webhook` / postgres suite + clearinghouse transient/terminal asserts.
- Residual Risk: Backlog below P0 unchanged. Do not merge. Do not apply live.
- Recurrence Count: 1
- Status: Active
- Audit: 2026-12-15, Jonathan, NACHO round-11 final P0. Do not merge. Do not apply live.
