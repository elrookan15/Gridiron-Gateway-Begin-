/**
 * RLS policy gate. Parses grant allowlists, then executes the migration and
 * rollback against throwaway lean and composite Postgres databases.
 * Run: npx tsx src/rlsPolicyTestSuite.ts
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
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
  sql.includes("fn_guard_contact_authorized") && sql.includes("gridiron.consent_write"),
);
check("rollback notes point at the executable rollback", sql.includes("Rollback notes") && sql.includes("20261215010000_athlete_column_split_and_ingest_rls.rollback.sql"));
check(
  "executable rollback drops the new guards and restores directory reads",
  rollback.includes("DROP TRIGGER IF EXISTS trg_guard_contact_authorized") &&
    rollback.includes("DROP FUNCTION IF EXISTS public.fn_guard_contact_authorized_insert") &&
    rollback.includes("gridiron_rls_privilege_snapshot") &&
    rollback.includes("rollback refused to invent grants") &&
    !/GRANT SELECT ON TABLE public\.(athlete_profiles|college_coaches|users|program_directory|coaching_staff)/.test(rollback) &&
    !/\bDROP\s+TABLE\b/i.test(rollback),
);
const writableBlock = sql.split("writable text[] := ARRAY[")[1]?.split("];")[0] ?? "";
check(
  "athlete self-update excludes ranking and measurable columns",
  writableBlock.includes("'first_name'") &&
    !writableBlock.includes("star_rating") &&
    !writableBlock.includes("position_tier") &&
    !writableBlock.includes("height_inches") &&
    !writableBlock.includes("weight_lbs") &&
    !writableBlock.includes("forty_yard_dash") &&
    !writableBlock.includes("vertical_jump_inches"),
);
check(
  "policy audit matches table, command, and permissive flag",
  sql.includes("p.permissive = 'PERMISSIVE'") &&
    sql.includes("allowed.tablename = p.tablename") &&
    sql.includes("allowed.cmd = p.cmd") &&
    sql.includes("users_self_update"),
);
check(
  "users name read stays available for the SPA join and role is not a column grant",
  sql.includes("USING (true)") &&
    sql.includes("users_own_authorization") &&
    !sql.includes("GRANT SELECT (role) ON TABLE public.users"),
);
check(
  "merge does not apply; the next db push is operator-only",
  sql.includes("The next operator") && sql.includes("supabase db push") && sql.includes("Apply is operator-only"),
);
check(
  "missing optional relations defer with NOTICE and do not abort the file",
  sql.includes("RAISE NOTICE") &&
    sql.includes("college_coaches absent on this schema; contact column split deferred") &&
    sql.includes("athlete_profiles academic columns absent on this schema; owner academic function deferred") &&
    sql.includes("program_directory absent on this schema; directory RLS deferred") &&
    sql.includes("coaching_staff absent on this schema; staff RLS deferred") &&
    sql.includes("users absent on this schema; PII and role lock deferred") &&
    !sql.includes("refusing to skip"),
);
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

function installedPostgresBinDirs(): string[] {
  const rootDir = "/usr/lib/postgresql";
  if (!fs.existsSync(rootDir)) return [];
  return fs
    .readdirSync(rootDir)
    .filter((entry) => /^\d+$/.test(entry))
    .sort((left, right) => Number(right) - Number(left))
    .map((version) => path.join(rootDir, version, "bin"));
}

function postgresBin(name: string): string {
  for (const dir of installedPostgresBinDirs()) {
    const candidate = path.join(dir, name);
    if (fs.existsSync(candidate)) return candidate;
  }
  const which = spawnSync("bash", ["-lc", `command -v ${name}`], { encoding: "utf8" });
  const found = (which.stdout ?? "").trim();
  if (found.length > 0 && fs.existsSync(found)) return found;
  return "";
}

function runPsql(psql: string, port: string, database: string, sqlText: string, user = os.userInfo().username): { status: number; output: string } {
  const result = spawnSync(
    psql,
    ["-h", "127.0.0.1", "-p", port, "-U", user, "-d", database, "-v", "ON_ERROR_STOP=1", "-X", "-q", "-t", "-A"],
    { encoding: "utf8", input: sqlText },
  );
  return { status: result.status ?? 1, output: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

function bootstrap(psql: string, port: string, database: string): void {
  const boot = runPsql(
    psql,
    port,
    database,
    `
    DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    `,
  );
  if (boot.status !== 0) {
    check("throwaway Postgres bootstrap", false, boot.output);
  } else {
    check("throwaway Postgres bootstrap", true);
  }
}

const LEAN_SEED = `
GRANT SELECT ON TABLE public.schools, public.college_coaches, public.athlete_profiles TO anon, authenticated;
INSERT INTO public.schools (school_id, institution_name, tier)
VALUES ('cfbd-fixture', 'Fixture Program', 'FCS');
INSERT INTO public.college_coaches (school_id, full_name, title, email, office_phone)
VALUES ('cfbd-fixture', 'Fixture Coach', 'Head Coach', NULL, NULL);
INSERT INTO public.athlete_profiles (athlete_id, first_name, last_name, grad_year, primary_position, star_rating)
VALUES ('ath-fixture', 'Fixture', 'Athlete', 2027, 'QB', 3);
`;

const COMPOSITE_DDL = `
CREATE TYPE division_tier_enum AS ENUM ('FBS_POWER_4', 'FBS_GROUP_OF_5', 'FCS', 'D2', 'D3', 'NAIA', 'JUCO', 'PREP');
CREATE TYPE program_data_source AS ENUM ('cfbd_api', 'sidearm_scrape', 'csv_bulk', 'manual');
CREATE TYPE coach_staff_role AS ENUM ('Head Coach', 'Offensive Coordinator', 'Defensive Coordinator', 'Position Coach', 'Recruiting Coordinator', 'Other');
CREATE TABLE schools (
  school_id VARCHAR(100) PRIMARY KEY,
  institution_name VARCHAR(255) NOT NULL,
  tier division_tier_enum NOT NULL
);
CREATE TABLE college_coaches (
  coach_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id VARCHAR(100) NOT NULL REFERENCES schools(school_id) ON DELETE CASCADE,
  full_name VARCHAR(255) NOT NULL,
  title VARCHAR(255) NOT NULL,
  email VARCHAR(255),
  office_phone VARCHAR(50),
  twitter_handle VARCHAR(100),
  source_url VARCHAR(500),
  last_verified_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE users (
  id UUID PRIMARY KEY,
  role TEXT NOT NULL,
  guardian_id UUID,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  phone TEXT,
  date_of_birth DATE,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);
CREATE TABLE athlete_profiles (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  first_name TEXT,
  last_name TEXT,
  primary_position TEXT,
  grad_class INTEGER,
  ncaa_eligibility_id TEXT,
  cumulative_gpa NUMERIC(3,2),
  core_ncaa_gpa NUMERIC(3,2),
  sat_score INTEGER,
  act_score INTEGER,
  star_rating INTEGER DEFAULT 0,
  contact_authorized BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE TABLE program_directory (
  id TEXT PRIMARY KEY,
  cfbd_id INTEGER UNIQUE,
  institution_name TEXT NOT NULL,
  classification TEXT NOT NULL,
  data_source program_data_source NOT NULL,
  last_synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE coaching_staff (
  id TEXT PRIMARY KEY,
  program_id TEXT NOT NULL REFERENCES program_directory(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  title TEXT NOT NULL,
  role_category coach_staff_role NOT NULL DEFAULT 'Other',
  email TEXT,
  phone TEXT,
  twitter_handle TEXT,
  staff_page_url TEXT NOT NULL,
  source program_data_source NOT NULL,
  last_verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);
GRANT SELECT ON TABLE public.schools, public.college_coaches, public.athlete_profiles, public.users, public.program_directory, public.coaching_staff TO anon, authenticated;
INSERT INTO public.schools (school_id, institution_name, tier) VALUES ('cfbd-fixture', 'Fixture Program', 'FCS');
INSERT INTO public.college_coaches (school_id, full_name, title) VALUES ('cfbd-fixture', 'Fixture Coach', 'Head Coach');
INSERT INTO public.users (id, role, first_name, last_name, email, phone, date_of_birth)
VALUES ('11111111-1111-1111-1111-111111111111', 'ATHLETE', 'Fixture', 'Athlete', 'fixture@example.invalid', NULL, NULL);
INSERT INTO public.athlete_profiles (user_id, primary_position, grad_class, sat_score, contact_authorized)
VALUES ('11111111-1111-1111-1111-111111111111', 'QB', 2027, 1200, FALSE);
CREATE TABLE public.parental_consents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  athlete_id TEXT NOT NULL,
  parent_name TEXT NOT NULL,
  parent_email TEXT NOT NULL,
  relationship TEXT NOT NULL,
  coppa_consent BOOLEAN NOT NULL,
  messaging_consent BOOLEAN NOT NULL,
  biometric_consent BOOLEAN NOT NULL,
  digital_signature TEXT NOT NULL
);
CREATE OR REPLACE FUNCTION public.fn_apply_parental_consent_authorization()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.athlete_profiles SET contact_authorized = TRUE WHERE user_id::text = NEW.athlete_id;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_apply_parental_consent
  AFTER INSERT ON public.parental_consents
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_apply_parental_consent_authorization();
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
CREATE POLICY stray_open ON public.users FOR SELECT TO authenticated USING (true);
CREATE POLICY college_coaches_public_read ON public.users FOR SELECT TO authenticated USING (true);
CREATE POLICY athlete_profiles_public_read ON public.athlete_profiles FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY users_restrictive_hold ON public.users AS RESTRICTIVE FOR SELECT TO authenticated USING (true);
INSERT INTO public.program_directory (id, institution_name, classification, data_source)
VALUES ('prog-fixture', 'Fixture Program', 'fcs', 'cfbd_api');
INSERT INTO public.coaching_staff (id, program_id, full_name, title, staff_page_url, source, is_active)
VALUES ('staff-fixture', 'prog-fixture', 'Fixture Coach', 'Head Coach', 'https://example.invalid/staff', 'sidearm_scrape', TRUE);
`;

function permissionDenied(output: string): boolean {
  return /permission denied|42501/i.test(output);
}

function assertDenied(psql: string, port: string, database: string, label: string, query: string): void {
  const result = runPsql(psql, port, database, `SET ROLE anon; ${query}`);
  check(label, result.status !== 0 && permissionDenied(result.output), result.output.trim());
}

function assertAuthenticated(
  psql: string,
  port: string,
  database: string,
  subject: string,
  label: string,
  query: string,
  allowed: boolean,
): void {
  const result = runPsql(
    psql,
    port,
    database,
    `SELECT set_config('request.jwt.claim.sub', '${subject}', false); SET ROLE authenticated; ${query}`,
  );
  const ok = allowed ? result.status === 0 : result.status !== 0 && permissionDenied(result.output);
  check(label, ok, result.output.trim());
}

function assertAllowed(psql: string, port: string, database: string, label: string, query: string): void {
  const result = runPsql(psql, port, database, `SET ROLE anon; ${query}`);
  check(label, result.status === 0, result.output.trim());
}

function executeShapes(): void {
  const initdb = postgresBin("initdb");
  const pgCtl = postgresBin("pg_ctl");
  const psql = postgresBin("psql");
  const pgIsReady = postgresBin("pg_isready");
  check(
    "throwaway Postgres binaries are present",
    initdb.length > 0 && pgCtl.length > 0 && psql.length > 0 && pgIsReady.length > 0,
    `${initdb} ${pgCtl} ${psql} ${pgIsReady}`,
  );
  if (initdb.length === 0 || pgCtl.length === 0 || psql.length === 0 || pgIsReady.length === 0) return;
  console.log(`throwaway Postgres binaries: ${initdb} ${pgCtl} ${psql} ${pgIsReady}`);

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gg-rls-pg-"));
  const port = "55433";
  const migration = fs.readFileSync(migrationPath, "utf8");
  const rollbackSql = fs.readFileSync(rollbackPath, "utf8");
  const leanSchema = fs.readFileSync(path.join(root, "schema.production.sql"), "utf8");
  try {
    const initialized = spawnSync(initdb, ["-D", dataDir, "--auth=trust", "--no-locale", "--encoding=UTF8"], { encoding: "utf8" });
    check("throwaway cluster initdb", initialized.status === 0, `${initialized.stdout ?? ""}${initialized.stderr ?? ""}`);
    if (initialized.status !== 0) return;
    const logFile = path.join(dataDir, "postgres.log");
    const started = spawnSync(
      pgCtl,
      ["-D", dataDir, "-l", logFile, "-o", `-p ${port} -k /tmp -c listen_addresses=127.0.0.1`, "-w", "start"],
      { encoding: "utf8", stdio: "ignore" },
    );
    const ready = spawnSync(pgIsReady, ["-h", "127.0.0.1", "-p", port], { encoding: "utf8" });
    const startLog = fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8") : "";
    check("throwaway cluster started", started.status === 0 && ready.status === 0, startLog);

    const leanDb = runPsql(psql, port, "postgres", "CREATE DATABASE gg_rls_lean;");
    check("lean database created", leanDb.status === 0, leanDb.output);
    bootstrap(psql, port, "gg_rls_lean");
    const leanApplySchema = runPsql(psql, port, "gg_rls_lean", leanSchema);
    check("lean production schema applied", leanApplySchema.status === 0, leanApplySchema.output);
    const leanSeed = runPsql(psql, port, "gg_rls_lean", LEAN_SEED);
    check("lean fixture seeded", leanSeed.status === 0, leanSeed.output);
    const leanMigration = runPsql(psql, port, "gg_rls_lean", migration);
    check("lean schema migration completes", leanMigration.status === 0, leanMigration.output);
    const leanAgain = runPsql(psql, port, "gg_rls_lean", migration);
    check("lean schema migration is idempotent", leanAgain.status === 0, leanAgain.output);
    const leanSelf = runPsql(
      psql,
      port,
      "gg_rls_lean",
      "INSERT INTO public.athlete_profiles (athlete_id, first_name, last_name, grad_year, primary_position, star_rating) VALUES ('11111111-1111-1111-1111-111111111111', 'Self', 'Athlete', 2027, 'QB', 3);",
    );
    check("lean self-update fixture seeded", leanSelf.status === 0, leanSelf.output);
    assertAuthenticated(
      psql,
      port,
      "gg_rls_lean",
      "11111111-1111-1111-1111-111111111111",
      "lean authenticated athlete can update own first_name",
      "UPDATE public.athlete_profiles SET first_name = 'Selfed' WHERE athlete_id = '11111111-1111-1111-1111-111111111111';",
      true,
    );
    assertAuthenticated(
      psql,
      port,
      "gg_rls_lean",
      "11111111-1111-1111-1111-111111111111",
      "lean authenticated athlete cannot update own star_rating",
      "UPDATE public.athlete_profiles SET star_rating = 5 WHERE athlete_id = '11111111-1111-1111-1111-111111111111';",
      false,
    );
    const leanPolicy = runPsql(
      psql,
      port,
      "gg_rls_lean",
      "SELECT count(*) FROM pg_policies WHERE tablename = 'college_coaches' AND policyname = 'college_coaches_public_read';",
    );
    check("lean schema creates college_coaches read policy", leanPolicy.output.trim() === "1", leanPolicy.output.trim());
    assertDenied(psql, port, "gg_rls_lean", "lean anon cannot select college_coaches.email", "SELECT email FROM public.college_coaches;");
    assertDenied(psql, port, "gg_rls_lean", "lean anon cannot select college_coaches.office_phone", "SELECT office_phone FROM public.college_coaches;");
    assertAllowed(psql, port, "gg_rls_lean", "lean anon can select college_coaches.full_name", "SELECT full_name FROM public.college_coaches;");
    assertAllowed(psql, port, "gg_rls_lean", "lean anon can select athlete scouting name", "SELECT first_name FROM public.athlete_profiles;");
    const leanRollback = runPsql(psql, port, "gg_rls_lean", rollbackSql);
    check("lean schema rollback completes", leanRollback.status === 0, leanRollback.output);
    const leanTrigger = runPsql(
      psql,
      port,
      "gg_rls_lean",
      "SELECT count(*) FROM pg_trigger WHERE tgname = 'trg_guard_contact_authorized_insert';",
    );
    check("lean rollback leaves no contact insert trigger", leanTrigger.output.trim() === "0", leanTrigger.output.trim());
    const leanGrant = runPsql(
      psql,
      port,
      "gg_rls_lean",
      "SELECT has_table_privilege('anon', 'public.college_coaches', 'SELECT');",
    );
    check("lean rollback restores college_coaches SELECT", leanGrant.output.trim() === "t", leanGrant.output.trim());
    const leanUpdateGrant = runPsql(
      psql,
      port,
      "gg_rls_lean",
      "SELECT has_table_privilege('authenticated', 'public.athlete_profiles', 'UPDATE');",
    );
    check("lean rollback does not invent athlete UPDATE", leanUpdateGrant.output.trim() === "f", leanUpdateGrant.output.trim());

    const compositeDb = runPsql(psql, port, "postgres", "CREATE DATABASE gg_rls_composite;");
    check("composite database created", compositeDb.status === 0, compositeDb.output);
    bootstrap(psql, port, "gg_rls_composite");
    const compositeSchema = runPsql(psql, port, "gg_rls_composite", COMPOSITE_DDL);
    check("composite schema applied", compositeSchema.status === 0, compositeSchema.output);
    const compositeMigration = runPsql(psql, port, "gg_rls_composite", migration);
    check("composite schema migration completes", compositeMigration.status === 0, compositeMigration.output);
    const compositeAgain = runPsql(psql, port, "gg_rls_composite", migration);
    check("composite schema migration is idempotent", compositeAgain.status === 0, compositeAgain.output);
    const stray = runPsql(
      psql,
      port,
      "gg_rls_composite",
      "SELECT count(*) FROM pg_policies WHERE tablename = 'users' AND policyname = 'stray_open';",
    );
    check("composite migration drops stray permissive users policy", stray.output.trim() === "0", stray.output.trim());
    const wrongTable = runPsql(
      psql,
      port,
      "gg_rls_composite",
      "SELECT count(*) FROM pg_policies WHERE tablename = 'users' AND policyname = 'college_coaches_public_read';",
    );
    check("composite migration drops an allowlisted name on the wrong table", wrongTable.output.trim() === "0", wrongTable.output.trim());
    const wrongCmd = runPsql(
      psql,
      port,
      "gg_rls_composite",
      "SELECT count(*) FROM pg_policies WHERE tablename = 'athlete_profiles' AND policyname = 'athlete_profiles_public_read' AND cmd = 'UPDATE';",
    );
    check("composite migration drops an allowlisted name on the wrong command", wrongCmd.output.trim() === "0", wrongCmd.output.trim());
    const restrictive = runPsql(
      psql,
      port,
      "gg_rls_composite",
      "SELECT count(*) FROM pg_policies WHERE tablename = 'users' AND policyname = 'users_restrictive_hold' AND permissive = 'RESTRICTIVE';",
    );
    check("composite migration preserves a restrictive policy", restrictive.output.trim() === "1", restrictive.output.trim());
    const writeGrant = runPsql(
      psql,
      port,
      "gg_rls_composite",
      "SELECT has_column_privilege('authenticated', 'public.athlete_profiles', 'sat_score', 'UPDATE');",
    );
    check("composite authenticated cannot update sat_score", writeGrant.output.trim() === "f", writeGrant.output.trim());
    assertDenied(psql, port, "gg_rls_composite", "composite anon cannot select athlete user_id", "SELECT user_id FROM public.athlete_profiles;");
    assertAuthenticated(
      psql,
      port,
      "gg_rls_composite",
      "11111111-1111-1111-1111-111111111111",
      "composite authenticated athlete can select own user_id",
      "SELECT user_id FROM public.athlete_profiles;",
      true,
    );
    assertAuthenticated(
      psql,
      port,
      "gg_rls_composite",
      "11111111-1111-1111-1111-111111111111",
      "composite authenticated athlete can read own role through the scoped function",
      "SELECT role FROM public.users_own_authorization();",
      true,
    );
    assertAuthenticated(
      psql,
      port,
      "gg_rls_composite",
      "11111111-1111-1111-1111-111111111111",
      "composite authenticated athlete cannot select role as a users column",
      "SELECT role FROM public.users;",
      false,
    );
    const otherUser = runPsql(
      psql,
      port,
      "gg_rls_composite",
      `INSERT INTO public.users (id, role, first_name, last_name, email)
       VALUES ('33333333-3333-3333-3333-333333333333', 'HEAD_COACH', 'Other', 'User', 'other@example.invalid');
       INSERT INTO public.athlete_profiles (user_id, primary_position, grad_class, star_rating, contact_authorized)
       VALUES ('33333333-3333-3333-3333-333333333333', 'WR', 2028, 2, FALSE);`,
    );
    check("composite second athlete seeded", otherUser.status === 0, otherUser.output);
    const enumerated = runPsql(
      psql,
      port,
      "gg_rls_composite",
      `SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
       SET ROLE authenticated;
       SELECT count(*) FROM public.users;`,
    );
    check(
      "composite authenticated users name read includes the joined user",
      enumerated.status === 0 && Number(enumerated.output.trim().split("\n").at(-1)) >= 2,
      enumerated.output.trim(),
    );
    assertAuthenticated(
      psql,
      port,
      "gg_rls_composite",
      "11111111-1111-1111-1111-111111111111",
      "composite authenticated athlete can read another user name for the SPA join",
      "SELECT first_name FROM public.users WHERE id = '33333333-3333-3333-3333-333333333333';",
      true,
    );
    assertAuthenticated(
      psql,
      port,
      "gg_rls_composite",
      "11111111-1111-1111-1111-111111111111",
      "composite authenticated athlete can update own users first_name",
      "UPDATE public.users SET first_name = 'Selfed' WHERE id = '11111111-1111-1111-1111-111111111111';",
      true,
    );
    assertAuthenticated(
      psql,
      port,
      "gg_rls_composite",
      "11111111-1111-1111-1111-111111111111",
      "composite authenticated athlete cannot update own star_rating",
      "UPDATE public.athlete_profiles SET star_rating = 5 WHERE user_id = '11111111-1111-1111-1111-111111111111';",
      false,
    );
    const crossUpdate = runPsql(
      psql,
      port,
      "gg_rls_composite",
      `SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
       SET ROLE authenticated;
       UPDATE public.athlete_profiles SET first_name = 'Hijacked' WHERE user_id = '33333333-3333-3333-3333-333333333333';
       SELECT first_name FROM public.athlete_profiles WHERE user_id = '33333333-3333-3333-3333-333333333333';`,
    );
    check(
      "composite authenticated athlete cannot update another athlete",
      crossUpdate.status === 0 && !crossUpdate.output.includes("Hijacked"),
      crossUpdate.output.trim(),
    );
    const nested = runPsql(
      psql,
      port,
      "gg_rls_composite",
      `CREATE FUNCTION public.zz_nested_contact() RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN
         UPDATE public.athlete_profiles SET contact_authorized = TRUE WHERE user_id = NEW.user_id;
         RETURN NEW;
       END $$;
       CREATE TRIGGER zz_nested_contact AFTER UPDATE OF first_name ON public.athlete_profiles
         FOR EACH ROW EXECUTE FUNCTION public.zz_nested_contact();
       SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
       SET ROLE authenticated;
       UPDATE public.athlete_profiles SET first_name = 'Nested' WHERE user_id = '11111111-1111-1111-1111-111111111111';`,
    );
    const contactAfterNested = runPsql(
      psql,
      port,
      "gg_rls_composite",
      "SELECT contact_authorized FROM public.athlete_profiles WHERE user_id = '11111111-1111-1111-1111-111111111111';",
    );
    check(
      "composite nested trigger cannot flip contact_authorized",
      nested.status !== 0 && contactAfterNested.output.trim() === "f",
      `${nested.output.trim()} contact=${contactAfterNested.output.trim()}`,
    );
    const dropNested = runPsql(psql, port, "gg_rls_composite", "DROP TRIGGER IF EXISTS zz_nested_contact ON public.athlete_profiles;");
    check("composite nested trigger removed", dropNested.status === 0, dropNested.output);
    const consent = runPsql(
      psql,
      port,
      "gg_rls_composite",
      `INSERT INTO public.parental_consents (
         athlete_id, parent_name, parent_email, relationship, coppa_consent, messaging_consent, biometric_consent, digital_signature
       ) VALUES (
         '11111111-1111-1111-1111-111111111111', 'Parent Name', 'parent@example.invalid', 'MOTHER', TRUE, TRUE, TRUE, 'Parent Name'
       );
       SELECT contact_authorized FROM public.athlete_profiles WHERE user_id = '11111111-1111-1111-1111-111111111111';`,
    );
    check("composite parental consent sets contact_authorized", consent.status === 0 && consent.output.trim() === "t", consent.output.trim());
    const revoked = runPsql(
      psql,
      port,
      "gg_rls_composite",
      `SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
       SET ROLE authenticated;
       SELECT public.fn_revoke_contact_authorization('11111111-1111-1111-1111-111111111111');
       RESET ROLE;
       SELECT contact_authorized FROM public.athlete_profiles WHERE user_id = '11111111-1111-1111-1111-111111111111';`,
    );
    check("composite athlete can revoke contact authorization", revoked.status === 0 && revoked.output.trim().endsWith("f"), revoked.output.trim());
    assertDenied(psql, port, "gg_rls_composite", "composite anon cannot select users.email", "SELECT email FROM public.users;");
    assertDenied(psql, port, "gg_rls_composite", "composite anon cannot select coaching_staff.email", "SELECT email FROM public.coaching_staff;");
    assertDenied(psql, port, "gg_rls_composite", "composite anon cannot select athlete sat_score", "SELECT sat_score FROM public.athlete_profiles;");
    assertAllowed(psql, port, "gg_rls_composite", "composite anon can select coaching staff name", "SELECT full_name FROM public.coaching_staff;");
    const contactInsert = runPsql(
      psql,
      port,
      "gg_rls_composite",
      `INSERT INTO public.users (id, role, first_name, last_name, email)
       VALUES ('22222222-2222-2222-2222-222222222222', 'ATHLETE', 'Second', 'Athlete', 'second@example.invalid');
       INSERT INTO public.athlete_profiles (user_id, contact_authorized)
       VALUES ('22222222-2222-2222-2222-222222222222', TRUE);`,
    );
    check(
      "composite insert cannot set contact_authorized",
      contactInsert.status !== 0 && contactInsert.output.includes("contact_authorized cannot be set on insert"),
      contactInsert.output.trim(),
    );
    const compositeRollback = runPsql(psql, port, "gg_rls_composite", rollbackSql);
    check("composite schema rollback completes", compositeRollback.status === 0, compositeRollback.output);
    const restoredStray = runPsql(
      psql,
      port,
      "gg_rls_composite",
      "SELECT count(*) FROM pg_policies WHERE tablename = 'users' AND policyname = 'stray_open';",
    );
    check("composite rollback restores the snapshotted users policy", restoredStray.output.trim() === "1", restoredStray.output.trim());
    const hardenedGone = runPsql(
      psql,
      port,
      "gg_rls_composite",
      "SELECT count(*) FROM pg_policies WHERE tablename = 'users' AND policyname = 'users_select_authenticated';",
    );
    check("composite rollback drops the hardening users policy", hardenedGone.output.trim() === "0", hardenedGone.output.trim());
    const compositeGrant = runPsql(
      psql,
      port,
      "gg_rls_composite",
      "SELECT has_table_privilege('anon', 'public.users', 'SELECT') AND has_table_privilege('anon', 'public.college_coaches', 'SELECT') AND has_column_privilege('anon', 'public.users', 'email', 'SELECT');",
    );
    check("composite rollback restores the prior SELECT grants", compositeGrant.output.trim() === "t", compositeGrant.output.trim());
  } finally {
    spawnSync(pgCtl, ["-D", dataDir, "-m", "fast", "stop"], { encoding: "utf8", stdio: "ignore" });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

executeShapes();

if (failures > 0) {
  console.error(`rls policy suite failed: ${failures}`);
  process.exit(1);
}

console.log("rls policy suite passed");
