/**
 * Static RLS policy gate. Does not connect to Postgres.
 * Run: npx tsx src/rlsPolicyTestSuite.ts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migrationPath = path.join(
  root,
  "supabase/migrations/20261215010000_athlete_column_split_and_ingest_rls.sql",
);

let failures = 0;

function check(name: string, condition: boolean, detail?: string): void {
  if (condition) {
    console.log(`[PASS] ${name}`);
    return;
  }
  failures += 1;
  console.error(`[FAIL] ${name}${detail ? ` — ${detail}` : ""}`);
}

if (!fs.existsSync(migrationPath)) {
  console.error("[FAIL] RLS hardening migration is missing");
  process.exit(1);
}

const sql = fs.readFileSync(migrationPath, "utf8");

check("migration is forward-only and idempotent", sql.includes("IF to_regclass") && !/\bDROP TABLE\b/i.test(sql));
check("athlete_profiles RLS stays enabled", sql.includes("ALTER TABLE public.athlete_profiles ENABLE ROW LEVEL SECURITY"));
check("anon table-wide select is revoked", /REVOKE SELECT ON TABLE public\.athlete_profiles FROM anon/i.test(sql));
check("academic columns are not granted to anon", !/GRANT SELECT \([^)]*sat_score[^)]*\) ON TABLE public\.athlete_profiles TO anon/i.test(sql));
check("GPA is not granted to anon", !/GRANT SELECT \([^)]*cumulative_gpa[^)]*\) ON TABLE public\.athlete_profiles TO anon/i.test(sql));
check("NCAA eligibility id is not granted to anon", !/GRANT SELECT \([^)]*ncaa_eligibility_id[^)]*\) ON TABLE public\.athlete_profiles TO anon/i.test(sql));
check(
  "public scouting grant includes star_rating",
  sql.includes("'star_rating'") && sql.includes("GRANT SELECT (%s) ON TABLE public.athlete_profiles TO anon, authenticated"),
);
check("owner academic read is a security definer function", sql.includes("athlete_private_academics") && sql.includes("SECURITY DEFINER"));
check("program_directory RLS is enabled when the table exists", sql.includes("public.program_directory") && sql.includes("ENABLE ROW LEVEL SECURITY"));
check("coaching_staff RLS is enabled when the table exists", sql.includes("public.coaching_staff") && sql.includes("ENABLE ROW LEVEL SECURITY"));
check("coaching_staff email is not granted to anon", !/GRANT SELECT \([^)]*\bemail\b[^)]*\) ON TABLE public\.coaching_staff TO anon/i.test(sql));
check("coaching_staff phone is not granted to anon", !/GRANT SELECT \([^)]*\bphone\b[^)]*\) ON TABLE public\.coaching_staff TO anon/i.test(sql));

if (failures > 0) {
  console.error(`rls policy suite failed: ${failures}`);
  process.exit(1);
}

console.log("rls policy suite passed");
