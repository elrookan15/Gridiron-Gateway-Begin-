/**
 * Static RLS policy gate. Does not connect to Postgres.
 * Parses grant allowlists so a private column added to an ARRAY fails the gate.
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
const schoolsApiPath = path.join(root, "src/services/schoolsApi.ts");

const ATHLETE_PRIVATE = [
  "sat_score",
  "act_score",
  "cumulative_gpa",
  "core_ncaa_gpa",
  "ncaa_eligibility_id",
  "contact_authorized",
  "date_of_birth",
] as const;

let failures = 0;

function check(name: string, condition: boolean, detail?: string): void {
  if (condition) {
    console.log(`[PASS] ${name}`);
    return;
  }
  failures += 1;
  console.error(`[FAIL] ${name}${detail ? ` — ${detail}` : ""}`);
}

function quotedColumnsAfter(sql: string, marker: string): string[] {
  const start = sql.indexOf(marker);
  if (start < 0) return [];
  const open = sql.indexOf("ARRAY[", start);
  const close = sql.indexOf("];", open);
  if (open < 0 || close < 0) return [];
  return [...sql.slice(open, close).matchAll(/'([^']+)'/g)].map((match) => match[1]);
}

function leaks(columns: string[], blocked: readonly string[]): string[] {
  return blocked.filter((column) => columns.includes(column));
}

function grantBlock(sql: string, table: string): string {
  const at = sql.indexOf(`to_regclass('public.${table}')`);
  if (at < 0) return "";
  const start = sql.lastIndexOf("DO $$", at);
  const end = sql.indexOf("END $$;", at);
  if (start < 0 || end < 0) return "";
  return sql.slice(start, end);
}

if (!fs.existsSync(migrationPath)) {
  console.error("[FAIL] RLS hardening migration is missing");
  process.exit(1);
}

const sql = fs.readFileSync(migrationPath, "utf8");
const rollbackPath = path.join(
  root,
  "supabase/rollbacks/20261215010000_athlete_column_split_and_ingest_rls.rollback.sql",
);
const rollback = fs.existsSync(rollbackPath) ? fs.readFileSync(rollbackPath, "utf8") : "";
const schoolsApi = fs.readFileSync(schoolsApiPath, "utf8");
const scouting = quotedColumnsAfter(sql, "scouting_columns text[]");
const programColumns = quotedColumnsAfter(grantBlock(sql, "program_directory"), "public_columns text[]");
const coachingColumns = quotedColumnsAfter(grantBlock(sql, "coaching_staff"), "public_columns text[]");
const coachDirectoryColumns = quotedColumnsAfter(grantBlock(sql, "college_coaches"), "public_columns text[]");

check("migration is forward-only and idempotent", sql.includes("IF to_regclass") && !/\bDROP\s+TABLE\b/i.test(sql));
check("athlete_profiles RLS stays enabled", sql.includes("ALTER TABLE public.athlete_profiles ENABLE ROW LEVEL SECURITY"));
check(
  "anon and PUBLIC table select is revoked",
  /REVOKE SELECT ON TABLE public\.athlete_profiles FROM PUBLIC, anon, authenticated/i.test(sql),
);
check(
  "pre-existing athlete column grants are revoked per column",
  sql.includes("REVOKE SELECT (%I) ON TABLE public.athlete_profiles FROM PUBLIC, anon, authenticated"),
);
check("scouting allowlist is parsed", scouting.includes("star_rating") && scouting.includes("athlete_id"));
check(
  "scouting allowlist excludes academic and COPPA columns",
  leaks(scouting, ATHLETE_PRIVATE).length === 0,
  leaks(scouting, ATHLETE_PRIVATE).join(", "),
);
check("owner academic read is a security definer function", sql.includes("athlete_private_academics") && sql.includes("SECURITY DEFINER"));
check("program_directory RLS is enabled when the table exists", sql.includes("public.program_directory") && sql.includes("ENABLE ROW LEVEL SECURITY"));
check(
  "program_directory pre-existing column grants are revoked",
  sql.includes("REVOKE SELECT (%I) ON TABLE public.program_directory FROM PUBLIC, anon, authenticated"),
);
check("program directory allowlist is parsed", programColumns.includes("institution_name"));
check("coaching_staff RLS is enabled when the table exists", sql.includes("public.coaching_staff") && sql.includes("ENABLE ROW LEVEL SECURITY"));
check(
  "coaching_staff pre-existing column grants are revoked",
  sql.includes("REVOKE SELECT (%I) ON TABLE public.coaching_staff FROM PUBLIC, anon, authenticated"),
);
check("coaching staff allowlist is parsed", coachingColumns.includes("full_name"));
check(
  "coaching_staff allowlist excludes email and phone",
  leaks(coachingColumns, ["email", "phone"]).length === 0,
  leaks(coachingColumns, ["email", "phone"]).join(", "),
);
check("college_coaches contact split is present", sql.includes("public.college_coaches") && coachDirectoryColumns.includes("full_name"));
check(
  "college_coaches allowlist excludes email and office_phone",
  leaks(coachDirectoryColumns, ["email", "office_phone"]).length === 0,
  leaks(coachDirectoryColumns, ["email", "office_phone"]).join(", "),
);
check(
  "college_coaches pre-existing column grants are revoked",
  sql.includes("REVOKE SELECT (%I) ON TABLE public.college_coaches FROM PUBLIC, anon, authenticated"),
);
check(
  "direct contact_authorized updates are rejected outside the consent trigger",
  sql.includes("fn_guard_contact_authorized") && sql.includes("pg_trigger_depth() < 2"),
);
check("rollback notes point at the executable rollback", sql.includes("Rollback notes") && sql.includes("20261215010000_athlete_column_split_and_ingest_rls.rollback.sql"));
check(
  "executable rollback drops the new guards and restores directory reads",
  rollback.includes("DROP TRIGGER IF EXISTS trg_guard_contact_authorized") &&
    rollback.includes("DROP FUNCTION IF EXISTS public.fn_guard_contact_authorized_insert") &&
    rollback.includes('CREATE POLICY "Users can view public user profiles"') &&
    rollback.includes('CREATE POLICY "college_coaches_public_read"') &&
    !/\bDROP\s+TABLE\b/i.test(rollback),
);
check("migration does not silently skip a missing control", !sql.includes("skipping") && sql.includes("refusing to skip"));
check(
  "college_coaches public read policy is created and asserted",
  sql.includes("CREATE POLICY college_coaches_public_read") && sql.includes("college_coaches_public_read policy was not created"),
);
check(
  "write and truncate grants are revoked",
  sql.includes("REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.college_coaches") &&
    sql.includes("REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.athlete_profiles"),
);
check(
  "insert cannot set contact_authorized",
  sql.includes("fn_guard_contact_authorized_insert") && sql.includes("contact_authorized cannot be set on insert"),
);
check(
  "guard functions pin search_path and revoke public execute",
  sql.includes("SET search_path = public, pg_temp") &&
    sql.includes("REVOKE ALL ON FUNCTION public.fn_guard_contact_authorized() FROM PUBLIC, anon, authenticated"),
);
check(
  "users PII columns stay off the authenticated grant and role updates are revoked",
  sql.includes("users_own_contact") &&
    sql.includes("REVOKE UPDATE (%I) ON TABLE public.users FROM PUBLIC, anon, authenticated") &&
    !quotedColumnsAfter(sql, "public_columns text[] := ARRAY[\n    'id',\n    'role'").includes("email"),
);

const grantedSelectLists = [...sql.matchAll(/GRANT SELECT \(([^)]+)\)/g)].map((match) => match[1] ?? "");
const additiveLeaks = grantedSelectLists.flatMap((list) =>
  [...ATHLETE_PRIVATE, "email", "phone", "office_phone", "date_of_birth"].filter((column) =>
    new RegExp(`\\b${column}\\b`).test(list),
  ),
);
check("no GRANT SELECT list includes a private column", additiveLeaks.length === 0, additiveLeaks.join(", "));

const coachSelect = schoolsApi.match(/from\("college_coaches"\)[\s\S]*?\.select\(\s*"([^"]+)"/);
const coachSelectList = coachSelect?.[1] ?? "";
check("SPA coach directory select is found", coachSelectList.includes("full_name"));
check(
  "SPA coach directory does not request email or office_phone",
  !/\bemail\b/.test(coachSelectList) && !/\boffice_phone\b/.test(coachSelectList),
  coachSelectList,
);

if (failures > 0) {
  console.error(`rls policy suite failed: ${failures}`);
  process.exit(1);
}

console.log("rls policy suite passed");
