/**
 * Static RLS policy gate for the migrations already on main.
 * Does not connect to Postgres. Column-grant hardening is a separate migration PR.
 * Run: npx tsx src/rlsPolicyTestSuite.ts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readMigration(name: string): string {
  const migrationPath = path.join(root, "supabase/migrations", name);
  if (!fs.existsSync(migrationPath)) {
    console.error(`[FAIL] missing migration ${name}`);
    process.exit(1);
  }
  return fs.readFileSync(migrationPath, "utf8");
}

let failures = 0;

function check(name: string, condition: boolean): void {
  if (condition) {
    console.log(`[PASS] ${name}`);
    return;
  }
  failures += 1;
  console.error(`[FAIL] ${name}`);
}

const athleteRls = readMigration("20260909170000_athlete_rls_and_scholarship_offers.sql");
const directoryRls = readMigration("20260909140000_directory_public_read_rls.sql");

check(
  "athlete_profiles RLS is enabled",
  athleteRls.includes("ALTER TABLE public.athlete_profiles ENABLE ROW LEVEL SECURITY"),
);
check(
  "athlete_profiles public read policy exists",
  athleteRls.includes('CREATE POLICY "athlete_profiles_public_read"'),
);
check(
  "schools RLS is enabled",
  directoryRls.includes("ALTER TABLE IF EXISTS public.schools ENABLE ROW LEVEL SECURITY"),
);
check(
  "college_coaches RLS is enabled",
  directoryRls.includes("ALTER TABLE IF EXISTS public.college_coaches ENABLE ROW LEVEL SECURITY"),
);
check(
  "college_coaches public read is SELECT only",
  directoryRls.includes('CREATE POLICY "college_coaches_public_read"') &&
    directoryRls.includes("FOR SELECT"),
);

if (failures > 0) {
  console.error(`rls policy suite failed: ${failures}`);
  process.exit(1);
}

console.log("rls policy suite passed");
