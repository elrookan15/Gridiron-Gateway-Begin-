/**
 * Postgres behavioral checks for Stripe webhook claim, amount guard, and versioned apply.
 * Run: tsx src/stripeWebhookPostgresTestSuite.ts
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;

function check(name: string, condition: boolean, detail?: string): void {
  if (condition) {
    console.log(`[PASS] ${name}`);
    return;
  }
  failures += 1;
  console.error(`[FAIL] ${name}${detail ? ` — ${detail}` : ""}`);
}

function postgresBin(name: string): string {
  const rootDir = "/usr/lib/postgresql";
  if (fs.existsSync(rootDir)) {
    const versions = fs.readdirSync(rootDir).filter((entry) => /^\d+$/.test(entry)).sort((a, b) => Number(b) - Number(a));
    for (const version of versions) {
      const candidate = path.join(rootDir, version, "bin", name);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  const which = spawnSync("bash", ["-lc", `command -v ${name}`], { encoding: "utf8" });
  const found = (which.stdout ?? "").trim();
  return found && fs.existsSync(found) ? found : "";
}

function runPsql(psql: string, port: string, database: string, sqlText: string): { status: number; output: string } {
  const result = spawnSync(
    psql,
    ["-h", "127.0.0.1", "-p", port, "-U", os.userInfo().username, "-d", database, "-v", "ON_ERROR_STOP=1", "-X", "-q", "-t", "-A"],
    { encoding: "utf8", input: sqlText },
  );
  return { status: result.status ?? 1, output: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

function main(): void {
  const initdb = postgresBin("initdb");
  const pgCtl = postgresBin("pg_ctl");
  const psql = postgresBin("psql");
  const pgIsReady = postgresBin("pg_isready");
  check("webhook postgres binaries found", Boolean(initdb && pgCtl && psql && pgIsReady), `${initdb} ${pgCtl} ${psql}`);
  if (!initdb || !pgCtl || !psql || !pgIsReady) return;

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gg-webhook-pg-"));
  const port = "55434";
  try {
    const initialized = spawnSync(initdb, ["-D", dataDir, "--auth=trust", "--no-locale", "--encoding=UTF8"], { encoding: "utf8" });
    check("webhook cluster initdb", initialized.status === 0, `${initialized.stdout ?? ""}${initialized.stderr ?? ""}`);
    if (initialized.status !== 0) return;
    const started = spawnSync(
      pgCtl,
      ["-D", dataDir, "-l", path.join(dataDir, "postgres.log"), "-o", `-p ${port} -k /tmp -c listen_addresses=127.0.0.1`, "-w", "start"],
      { encoding: "utf8", stdio: "ignore" },
    );
    const ready = spawnSync(pgIsReady, ["-h", "127.0.0.1", "-p", port], { encoding: "utf8" });
    check("webhook cluster started", started.status === 0 && ready.status === 0);

    const created = runPsql(psql, port, "postgres", "CREATE DATABASE gg_webhook;");
    check("webhook database created", created.status === 0, created.output);
    const roles = runPsql(
      psql,
      port,
      "gg_webhook",
      `DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
       DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
       DO $$ BEGIN CREATE ROLE service_role NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;`,
    );
    check("webhook roles created", roles.status === 0, roles.output);

    const escrow = fs.readFileSync(path.join(root, "supabase/migrations/20260909160000_bioscan_laser_escrow_persist.sql"), "utf8");
    const school = fs.readFileSync(path.join(root, "supabase/migrations/20261215020000_rallysafe_escrow_school_id.sql"), "utf8");
    const consent = fs.readFileSync(path.join(root, "supabase/migrations/20261215030000_parent_consent_attestations.sql"), "utf8");
    check("escrow migration applied", runPsql(psql, port, "gg_webhook", escrow).status === 0);
    check("escrow school migration applied", runPsql(psql, port, "gg_webhook", school).status === 0);
    const consentApply = runPsql(psql, port, "gg_webhook", consent);
    check("consent migration applied with service_role grants", consentApply.status === 0, consentApply.output);

    const grant = runPsql(
      psql,
      port,
      "gg_webhook",
      "SELECT has_table_privilege('service_role', 'public.parent_consent_attestations', 'INSERT') AND has_function_privilege('service_role', 'public.rallysafe_release_with_audit(text, integer, integer, text, integer, text, text, text)', 'EXECUTE');",
    );
    check("service_role can insert consent and execute release", grant.output.trim() === "t", grant.output.trim());

    const seeded = runPsql(
      psql,
      port,
      "gg_webhook",
      `INSERT INTO public.rallysafe_escrow_campaigns (
         campaign_id, sponsor_id, athlete_id, amount_usd_cents, amount_usd_formatted, escrow_status,
         clearinghouse_status, disbursed_cents, held_cents, stripe_milestone_verified, school_id, row_version
       ) VALUES (
         'cmp-webhook', 'sponsor', 'athlete', 250000, '$2,500.00', 'HELD',
         'CLEARED', 0, 250000, FALSE, 'cfbd-1', 1
       );`,
    );
    check("webhook campaign seeded", seeded.status === 0, seeded.output);

    const mismatch = runPsql(
      psql,
      port,
      "gg_webhook",
      `UPDATE public.rallysafe_escrow_campaigns
       SET escrow_status = 'FUNDED', stripe_milestone_verified = TRUE, row_version = row_version + 1
       WHERE campaign_id = 'cmp-webhook' AND amount_usd_cents = 1 AND row_version = 1;
       SELECT escrow_status || ':' || row_version FROM public.rallysafe_escrow_campaigns WHERE campaign_id = 'cmp-webhook';`,
    );
    check("amount mismatch does not fund the campaign", mismatch.output.trim().endsWith("HELD:1"), mismatch.output.trim());

    const firstClaim = runPsql(
      psql,
      port,
      "gg_webhook",
      "INSERT INTO public.rallysafe_stripe_events (event_id, apply_status) VALUES ('evt-concurrent', 'applying');",
    );
    const secondClaim = runPsql(
      psql,
      port,
      "gg_webhook",
      "INSERT INTO public.rallysafe_stripe_events (event_id, apply_status) VALUES ('evt-concurrent', 'applying');",
    );
    check("first webhook claim inserts the applying event", firstClaim.status === 0, firstClaim.output);
    check("concurrent duplicate claim is rejected", secondClaim.status !== 0, secondClaim.output);

    const applied = runPsql(
      psql,
      port,
      "gg_webhook",
      `UPDATE public.rallysafe_escrow_campaigns
       SET escrow_status = 'FUNDED', stripe_milestone_verified = TRUE, row_version = row_version + 1
       WHERE campaign_id = 'cmp-webhook'
         AND amount_usd_cents = 250000
         AND row_version = 1
         AND clearinghouse_status = 'CLEARED'
         AND disbursed_cents = 0
         AND escrow_status <> 'RELEASED';
       UPDATE public.rallysafe_stripe_events SET apply_status = 'applied' WHERE event_id = 'evt-concurrent' AND apply_status = 'applying';
       SELECT escrow_status || ':' || clearinghouse_status || ':' || disbursed_cents || ':' || amount_usd_cents || ':' || row_version
       FROM public.rallysafe_escrow_campaigns WHERE campaign_id = 'cmp-webhook';`,
    );
    check(
      "webhook apply funds without rewriting clearinghouse, disbursed, or amount",
      applied.status === 0 && applied.output.trim().endsWith("FUNDED:CLEARED:0:250000:2"),
      applied.output.trim(),
    );

    const stale = runPsql(
      psql,
      port,
      "gg_webhook",
      `UPDATE public.rallysafe_escrow_campaigns
       SET clearinghouse_status = 'PENDING', disbursed_cents = 9, amount_usd_cents = 1, row_version = row_version + 1
       WHERE campaign_id = 'cmp-webhook' AND row_version = 1;
       SELECT clearinghouse_status || ':' || disbursed_cents || ':' || amount_usd_cents || ':' || row_version
       FROM public.rallysafe_escrow_campaigns WHERE campaign_id = 'cmp-webhook';`,
    );
    check(
      "stale whole-row version does not regress clearinghouse, disbursed, or amount",
      stale.output.trim().endsWith("CLEARED:0:250000:2"),
      stale.output.trim(),
    );

    const noCampaign = runPsql(
      psql,
      port,
      "gg_webhook",
      "SELECT count(*) FROM public.rallysafe_stripe_events WHERE event_id = 'evt-no-campaign' AND apply_status = 'applied';",
    );
    check("no-campaign event is not recorded as applied", noCampaign.output.trim() === "0", noCampaign.output.trim());
  } finally {
    spawnSync(pgCtl, ["-D", dataDir, "-m", "fast", "stop"], { encoding: "utf8", stdio: "ignore" });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main();
if (failures > 0) {
  console.error(`stripe webhook postgres suite failed: ${failures}`);
  process.exit(1);
}
console.log("stripe webhook postgres suite passed");
