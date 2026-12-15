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
  sql.includes("fn_guard_contact_authorized") &&
    sql.includes("current_user NOT IN ('postgres', 'service_role', 'supabase_admin')") &&
    sql.includes("contact_authorized absent on athlete_profiles; COPPA update guard cannot fail open"),
);
check("rollback notes point at the executable rollback", sql.includes("Rollback notes") && sql.includes("20261215010000_athlete_column_split_and_ingest_rls.rollback.sql"));
check(
  "executable rollback drops the new guards and restores directory reads",
  rollback.includes("BEGIN;") &&
    rollback.trim().endsWith("COMMIT;") &&
    rollback.indexOf("rollback refused to invent grants") >= 0 &&
    rollback.indexOf("DROP TRIGGER IF EXISTS trg_guard_contact_authorized") >
      rollback.indexOf("rollback refused to invent grants") &&
    rollback.includes("fn_guard_contact_authorized_insert") &&
    rollback.includes("fn_apply_parental_consent_authorization") &&
    rollback.includes("trg_apply_parental_consent") &&
    rollback.includes("zero-grant inverse") &&
    rollback.includes("gridiron_rls_function_snapshot") &&
    rollback.indexOf("DROP POLICY IF EXISTS") < rollback.indexOf("users_own_authorization") &&
    rollback.includes("TO %s") &&
    rollback.includes("role_name IN ('public', 'PUBLIC', '-')") &&
    rollback.includes("gridiron_rls_privilege_snapshot") &&
    rollback.includes("rollback refused to invent grants") &&
    !/GRANT SELECT ON TABLE public\.(athlete_profiles|college_coaches|users|program_directory|coaching_staff)/.test(rollback) &&
    [...rollback.matchAll(/\bDROP\s+TABLE\b[^;]*/gi)].every((match) => match[0].includes("gridiron_rls_")),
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
  sql.includes("users_select_authenticated") &&
    sql.includes("p.user_id = users.id") &&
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
CREATE TYPE user_role AS ENUM ('ATHLETE', 'HEAD_COACH', 'COMPLIANCE_OFFICER');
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
  role user_role NOT NULL,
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
CREATE POLICY users_restrictive_hold ON public.users AS RESTRICTIVE FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.users
    WHERE users.id = auth.uid() AND users.role = 'ATHLETE'::user_role
  ));
CREATE POLICY users_select_authenticated ON public.users FOR SELECT TO authenticated
  USING (
    id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.users
      WHERE users.id = auth.uid() AND users.role = 'HEAD_COACH'::user_role
    )
  );
CREATE POLICY users_alias_role ON public.college_coaches AS RESTRICTIVE FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = auth.uid() AND u.role = 'COMPLIANCE_OFFICER'::user_role
  ));
CREATE POLICY users_any_role ON public.schools FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.users
    WHERE users.id = auth.uid()
      AND users.role = ANY (ARRAY['HEAD_COACH'::user_role, 'COMPLIANCE_OFFICER'::user_role])
  ));
CREATE POLICY users_join_role ON public.college_coaches AS RESTRICTIVE FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.schools s
    JOIN public.users u ON u.id = auth.uid()
    WHERE s.school_id = college_coaches.school_id AND u.role = 'COMPLIANCE_OFFICER'::user_role
  ));
ALTER TABLE public.schools ADD COLUMN IF NOT EXISTS role_tier text;
CREATE POLICY role_tier_hold ON public.schools FOR SELECT TO authenticated
  USING (role_tier IS NULL OR role_tier = 'staff');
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
    const leanContact = runPsql(
      psql,
      port,
      "gg_rls_lean",
      "ALTER TABLE public.athlete_profiles ADD COLUMN contact_authorized boolean NOT NULL DEFAULT false;",
    );
    check("lean rehearsal adds contact_authorized so the COPPA guard can install", leanContact.status === 0, leanContact.output);
    const leanConsentSchema = runPsql(
      psql,
      port,
      "gg_rls_lean",
      `CREATE TABLE public.parental_consents (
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
         UPDATE public.athlete_profiles SET contact_authorized = TRUE WHERE athlete_id::text = NEW.athlete_id;
         RETURN NEW;
       END;
       $$;
       CREATE TRIGGER trg_apply_parental_consent
         AFTER INSERT ON public.parental_consents
         FOR EACH ROW
         EXECUTE FUNCTION public.fn_apply_parental_consent_authorization();`,
    );
    check("lean parental consent migration applied", leanConsentSchema.status === 0, leanConsentSchema.output);
    const leanSeed = runPsql(psql, port, "gg_rls_lean", LEAN_SEED);
    check("lean fixture seeded", leanSeed.status === 0, leanSeed.output);
    const absentDb = runPsql(psql, port, "postgres", "CREATE DATABASE gg_rls_absent;");
    check("absent-column database created", absentDb.status === 0, absentDb.output);
    bootstrap(psql, port, "gg_rls_absent");
    const absentSchema = runPsql(psql, port, "gg_rls_absent", leanSchema);
    check("unmodified lean schema applied for the closed COPPA branch", absentSchema.status === 0, absentSchema.output);
    const absentMigration = runPsql(psql, port, "gg_rls_absent", migration);
    check(
      "lean schema without contact_authorized aborts the COPPA guard",
      absentMigration.status !== 0 && absentMigration.output.includes("contact_authorized absent"),
      absentMigration.output.trim(),
    );
    const leanMigration = runPsql(psql, port, "gg_rls_lean", migration);
    check("lean schema migration completes", leanMigration.status === 0, leanMigration.output);
    const leanAgain = runPsql(psql, port, "gg_rls_lean", migration);
    check("lean schema migration is idempotent", leanAgain.status === 0, leanAgain.output);
    const droppedSelf = runPsql(
      psql,
      port,
      "gg_rls_lean",
      "DROP POLICY athlete_profiles_self_update ON public.athlete_profiles;",
    );
    check("lean self-update policy dropped to simulate a partial rollback", droppedSelf.status === 0, droppedSelf.output);
    const staleApply = runPsql(psql, port, "gg_rls_lean", migration);
    check(
      "stale snapshot refuses re-apply after a partial rollback",
      staleApply.status !== 0 && staleApply.output.includes("stale RLS snapshot"),
      staleApply.output.trim(),
    );
    const restoredSelf = runPsql(psql, port, "gg_rls_lean", migration);
    check("partial-rollback refusal leaves the rehearsal database unchanged", restoredSelf.status !== 0, restoredSelf.output.trim());
    const recreateSelf = runPsql(
      psql,
      port,
      "gg_rls_lean",
      `CREATE POLICY athlete_profiles_self_update ON public.athlete_profiles FOR UPDATE TO authenticated
         USING (public.athlete_self_update_allowed(athlete_id)) WITH CHECK (public.athlete_self_update_allowed(athlete_id));`,
    );
    check("lean self-update policy restored for the remaining checks", recreateSelf.status === 0, recreateSelf.output);
    const leanSelf = runPsql(
      psql,
      port,
      "gg_rls_lean",
      "INSERT INTO public.athlete_profiles (athlete_id, first_name, last_name, grad_year, primary_position, star_rating) VALUES ('11111111-1111-1111-1111-111111111111', 'Self', 'Athlete', 2027, 'QB', 3);",
    );
    check("lean self-update fixture seeded", leanSelf.status === 0, leanSelf.output);
    const leanConsentFlip = runPsql(
      psql,
      port,
      "gg_rls_lean",
      `INSERT INTO public.parental_consents (
         athlete_id, parent_name, parent_email, relationship, coppa_consent, messaging_consent, biometric_consent, digital_signature
       ) VALUES (
         '11111111-1111-1111-1111-111111111111', 'Parent Name', 'parent@example.invalid', 'MOTHER', TRUE, TRUE, TRUE, 'Parent Name'
       );
       SELECT contact_authorized FROM public.athlete_profiles WHERE athlete_id = '11111111-1111-1111-1111-111111111111';`,
    );
    check(
      "lean parental consent flips contact_authorized",
      leanConsentFlip.status === 0 && leanConsentFlip.output.trim().endsWith("t"),
      leanConsentFlip.output.trim(),
    );
    const leanConsentMiss = runPsql(
      psql,
      port,
      "gg_rls_lean",
      `INSERT INTO public.parental_consents (
         athlete_id, parent_name, parent_email, relationship, coppa_consent, messaging_consent, biometric_consent, digital_signature
       ) VALUES (
         'missing-athlete', 'Parent Name', 'parent2@example.invalid', 'MOTHER', TRUE, TRUE, TRUE, 'Parent Name'
       );`,
    );
    check(
      "lean consent flip raises when no athlete row matches",
      leanConsentMiss.status !== 0 && /matched 0 athlete/.test(leanConsentMiss.output),
      leanConsentMiss.output.trim(),
    );
    const leanRevoke = runPsql(
      psql,
      port,
      "gg_rls_lean",
      `SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
       SET ROLE authenticated;
       SELECT public.fn_revoke_contact_authorization('11111111-1111-1111-1111-111111111111');
       RESET ROLE;
       SELECT contact_authorized FROM public.athlete_profiles WHERE athlete_id = '11111111-1111-1111-1111-111111111111';`,
    );
    check(
      "lean athlete can revoke contact authorization",
      leanRevoke.status === 0 && leanRevoke.output.trim().endsWith("f"),
      leanRevoke.output.trim(),
    );
    const leanRevokeMiss = runPsql(
      psql,
      port,
      "gg_rls_lean",
      `SELECT set_config('request.jwt.claim.sub', '99999999-9999-9999-9999-999999999999', false);
       SET ROLE authenticated;
       SELECT public.fn_revoke_contact_authorization('99999999-9999-9999-9999-999999999999');`,
    );
    check(
      "lean revoke raises when no athlete row matches",
      leanRevokeMiss.status !== 0 && /matched 0 athlete|matched no athlete/.test(leanRevokeMiss.output),
      leanRevokeMiss.output.trim(),
    );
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
    const leanOwn = runPsql(
      psql,
      port,
      "gg_rls_lean",
      `SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
       SET ROLE authenticated;
       SELECT public.athlete_assert_self('11111111-1111-1111-1111-111111111111');`,
    );
    check("lean athlete_assert_self accepts the matching auth uid", leanOwn.status === 0, leanOwn.output.trim());
    const leanMismatch = runPsql(
      psql,
      port,
      "gg_rls_lean",
      `SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
       SET ROLE authenticated;
       UPDATE public.athlete_profiles SET first_name = 'Nope' WHERE athlete_id = 'ath-fixture';`,
    );
    check(
      "lean athlete_id that is not the auth uid raises instead of a silent no-op",
      leanMismatch.status !== 0 && /42501|does not match/i.test(leanMismatch.output),
      leanMismatch.output.trim(),
    );
    const halfApply = runPsql(
      psql,
      port,
      "gg_rls_lean",
      "UPDATE public.gridiron_rls_apply_state SET applied = false; DROP POLICY athlete_profiles_self_update ON public.athlete_profiles;",
    );
    check("lean half-apply marker cleared", halfApply.status === 0, halfApply.output);
    const halfRollbackDb = runPsql(psql, port, "postgres", "CREATE DATABASE gg_rls_half;");
    check("half-apply rollback database created", halfRollbackDb.status === 0, halfRollbackDb.output);
    bootstrap(psql, port, "gg_rls_half");
    const halfSchema = runPsql(
      psql,
      port,
      "gg_rls_half",
      `${leanSchema}
       ALTER TABLE public.athlete_profiles ADD COLUMN contact_authorized boolean NOT NULL DEFAULT false;
       ${LEAN_SEED}`,
    );
    check("half-apply rollback schema seeded", halfSchema.status === 0, halfSchema.output);
    const halfMigration = runPsql(psql, port, "gg_rls_half", migration);
    check("half-apply rollback migration completes", halfMigration.status === 0, halfMigration.output);
    const halfBroken = runPsql(
      psql,
      port,
      "gg_rls_half",
      "UPDATE public.gridiron_rls_apply_state SET applied = false; DROP POLICY athlete_profiles_self_update ON public.athlete_profiles;",
    );
    check("half-apply state prepared for rollback", halfBroken.status === 0, halfBroken.output);
    const halfRollback = runPsql(psql, port, "gg_rls_half", rollbackSql);
    const halfGrant = runPsql(
      psql,
      port,
      "gg_rls_half",
      "SELECT has_table_privilege('anon', 'public.college_coaches', 'SELECT');",
    );
    check(
      "rollback after half-apply completes and restores the snapshotted college_coaches grant",
      halfRollback.status === 0 && halfGrant.output.trim() === "t",
      `${halfRollback.output.trim()} grant=${halfGrant.output.trim()}`,
    );
    const recovered = runPsql(psql, port, "gg_rls_lean", migration);
    const recoveredPolicy = runPsql(
      psql,
      port,
      "gg_rls_lean",
      "SELECT count(*) FROM pg_policies WHERE tablename = 'athlete_profiles' AND policyname = 'athlete_profiles_self_update';",
    );
    check(
      "lean half-apply recovers on re-apply",
      recovered.status === 0 && recoveredPolicy.output.trim() === "1",
      `${recovered.output.trim()} policy=${recoveredPolicy.output.trim()}`,
    );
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
    const rewritten = runPsql(
      psql,
      port,
      "gg_rls_composite",
      `SELECT count(*) FROM pg_policies
       WHERE schemaname = 'public'
         AND (
           coalesce(qual, '') LIKE '%users_own_authorization%'
           OR coalesce(with_check, '') LIKE '%users_own_authorization%'
         )
         AND coalesce(qual, '') NOT LIKE '%users.role%'
         AND coalesce(with_check, '') NOT LIKE '%users.role%';`,
    );
    check("composite migration rewrites users.role policies through the scoped function", Number(rewritten.output.trim()) >= 1, rewritten.output.trim());
    const restrictiveRewrite = runPsql(
      psql,
      port,
      "gg_rls_composite",
      `SELECT permissive || ' ' || coalesce(qual, '') FROM pg_policies
       WHERE tablename = 'users' AND policyname = 'users_restrictive_hold';`,
    );
    check(
      "composite rewrite keeps the restrictive users.role policy restrictive",
      restrictiveRewrite.output.startsWith("RESTRICTIVE") && restrictiveRewrite.output.includes("users_own_authorization"),
      restrictiveRewrite.output.trim(),
    );
    const aliasRewrite = runPsql(
      psql,
      port,
      "gg_rls_composite",
      "SELECT coalesce(qual, '') FROM pg_policies WHERE tablename = 'college_coaches' AND policyname = 'users_alias_role';",
    );
    check(
      "composite rewrite covers an aliased users.role policy",
      aliasRewrite.output.includes("users_own_authorization") && !aliasRewrite.output.includes("u.role"),
      aliasRewrite.output.trim(),
    );
    const joinRewrite = runPsql(
      psql,
      port,
      "gg_rls_composite",
      "SELECT coalesce(qual, '') FROM pg_policies WHERE tablename = 'college_coaches' AND policyname = 'users_join_role';",
    );
    check(
      "composite rewrite covers a JOIN users role policy",
      joinRewrite.output.includes("users_own_authorization") && !joinRewrite.output.includes("u.role"),
      joinRewrite.output.trim(),
    );
    const roleTier = runPsql(
      psql,
      port,
      "gg_rls_composite",
      "SELECT coalesce(qual, '') FROM pg_policies WHERE tablename = 'schools' AND policyname = 'role_tier_hold';",
    );
    check("composite rewrite leaves a role_tier policy unchanged", roleTier.output.includes("role_tier") && !roleTier.output.includes("users_own_authorization"), roleTier.output.trim());
    const appliedMarker = runPsql(psql, port, "gg_rls_composite", "SELECT applied FROM public.gridiron_rls_apply_state;");
    check("composite apply marker is true only after rewrite", appliedMarker.output.trim() === "t", appliedMarker.output.trim());
    const anyRewrite = runPsql(
      psql,
      port,
      "gg_rls_composite",
      "SELECT coalesce(qual, '') FROM pg_policies WHERE tablename = 'schools' AND policyname = 'users_any_role';",
    );
    check(
      "composite rewrite casts an ANY role comparison to text",
      anyRewrite.output.includes("users_own_authorization") && anyRewrite.output.includes("::text") && !anyRewrite.output.includes("users.role"),
      anyRewrite.output.trim(),
    );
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
    const staffUser = runPsql(
      psql,
      port,
      "gg_rls_composite",
      `INSERT INTO public.users (id, role, first_name, last_name, email)
       VALUES ('44444444-4444-4444-4444-444444444444', 'COMPLIANCE_OFFICER', 'Staff', 'Officer', 'staff@example.invalid');`,
    );
    check("composite staff user seeded", staffUser.status === 0, staffUser.output);
    const staffHidden = runPsql(
      psql,
      port,
      "gg_rls_composite",
      `SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
       SET ROLE authenticated;
       SELECT count(*) FROM public.users WHERE id = '44444444-4444-4444-4444-444444444444';`,
    );
    check(
      "composite authenticated athlete cannot enumerate a staff user id",
      staffHidden.status === 0 && staffHidden.output.trim().split("\n").at(-1) === "0",
      staffHidden.output.trim(),
    );
    const gucFlip = runPsql(
      psql,
      port,
      "gg_rls_composite",
      `SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
       SET ROLE authenticated;
       SELECT set_config('gridiron.consent_write', 'on', true);
       UPDATE public.athlete_profiles SET contact_authorized = TRUE WHERE user_id = '11111111-1111-1111-1111-111111111111';`,
    );
    check("client consent GUC cannot flip contact_authorized", gucFlip.status !== 0, gucFlip.output.trim());
    const wrongRevoke = runPsql(
      psql,
      port,
      "gg_rls_composite",
      `SELECT set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', false);
       SET ROLE authenticated;
       DO $$
       BEGIN
         PERFORM public.fn_revoke_contact_authorization('11111111-1111-1111-1111-111111111111');
         RAISE EXCEPTION 'silent';
       EXCEPTION WHEN insufficient_privilege THEN
         RAISE NOTICE '42501';
       END $$;`,
    );
    check(
      "revoke for another athlete raises 42501",
      wrongRevoke.status === 0 && wrongRevoke.output.includes("42501"),
      wrongRevoke.output.trim(),
    );
    const roleSeed = runPsql(
      psql,
      port,
      "gg_rls_composite",
      `DO $$ BEGIN CREATE ROLE service_role NOLOGIN BYPASSRLS; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
       GRANT USAGE ON SCHEMA public TO service_role;
       GRANT SELECT, UPDATE ON TABLE public.users TO service_role;
       SET ROLE service_role;
       UPDATE public.users SET guardian_id = '44444444-4444-4444-4444-444444444444' WHERE id = '11111111-1111-1111-1111-111111111111';
       RESET ROLE;
       SELECT guardian_id FROM public.users WHERE id = '11111111-1111-1111-1111-111111111111';`,
    );
    check(
      "service_role can seed guardian_id",
      roleSeed.status === 0 && roleSeed.output.includes("44444444-4444-4444-4444-444444444444"),
      roleSeed.output.trim(),
    );
    const publicPolicy = runPsql(
      psql,
      port,
      "gg_rls_composite",
      `CREATE POLICY fixture_to_public ON public.college_coaches FOR SELECT TO PUBLIC USING (true);`,
    );
    check("composite TO PUBLIC policy seeded before rollback", publicPolicy.status === 0, publicPolicy.output);
    const snapshotPublic = runPsql(
      psql,
      port,
      "gg_rls_composite",
      `INSERT INTO public.gridiron_rls_policy_snapshot (tablename, policyname, permissive, roles, cmd, qual, with_check)
       VALUES ('college_coaches', 'fixture_to_public', 'PERMISSIVE', ARRAY['public'], 'SELECT', 'true', NULL)
       ON CONFLICT DO NOTHING;`,
    );
    check("composite snapshot records the TO PUBLIC policy", snapshotPublic.status === 0, snapshotPublic.output);
    const compositeRollback = runPsql(psql, port, "gg_rls_composite", rollbackSql);
    check("composite schema rollback completes", compositeRollback.status === 0, compositeRollback.output);
    const restoredStray = runPsql(
      psql,
      port,
      "gg_rls_composite",
      "SELECT count(*) FROM pg_policies WHERE tablename = 'users' AND policyname = 'stray_open';",
    );
    check("composite rollback restores the snapshotted users policy", restoredStray.output.trim() === "1", restoredStray.output.trim());
    const restoredApply = runPsql(
      psql,
      port,
      "gg_rls_composite",
      "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'fn_apply_parental_consent_authorization';",
    );
    check("composite rollback restores the pre-existing consent apply function", restoredApply.output.trim() === "1", restoredApply.output.trim());
    const restoredAuthz = runPsql(
      psql,
      port,
      "gg_rls_composite",
      "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'users_own_authorization';",
    );
    check("composite rollback drops users_own_authorization after policies no longer depend on it", restoredAuthz.output.trim() === "0", restoredAuthz.output.trim());
    const hardenedGone = runPsql(
      psql,
      port,
      "gg_rls_composite",
      "SELECT count(*) FROM pg_policies WHERE tablename = 'users' AND policyname = 'users_select_authenticated';",
    );
    const restoredUsersPolicy = runPsql(
      psql,
      port,
      "gg_rls_composite",
      "SELECT coalesce(qual, '') FROM pg_policies WHERE tablename = 'users' AND policyname = 'users_select_authenticated';",
    );
    check(
      "composite rollback restores the snapshotted users read policy",
      hardenedGone.output.trim() === "1" && restoredUsersPolicy.output.includes("users") && !restoredUsersPolicy.output.includes("users_own_authorization"),
      restoredUsersPolicy.output.trim(),
    );
    const compositeGrant = runPsql(
      psql,
      port,
      "gg_rls_composite",
      "SELECT has_table_privilege('anon', 'public.users', 'SELECT') AND has_table_privilege('anon', 'public.college_coaches', 'SELECT') AND has_column_privilege('anon', 'public.users', 'email', 'SELECT');",
    );
    check("composite rollback restores the prior SELECT grants", compositeGrant.output.trim() === "t", compositeGrant.output.trim());
    const restoredPublic = runPsql(
      psql,
      port,
      "gg_rls_composite",
      "SELECT roles::text FROM pg_policies WHERE tablename = 'college_coaches' AND policyname = 'fixture_to_public';",
    );
    check(
      "composite rollback restores a TO PUBLIC policy as PUBLIC",
      restoredPublic.status === 0 && restoredPublic.output.includes("public") && !restoredPublic.output.includes("\"PUBLIC\""),
      restoredPublic.output.trim(),
    );
    const canonicalDb = runPsql(psql, port, "postgres", "CREATE DATABASE gg_rls_canonical;");
    check("canonical database created", canonicalDb.status === 0, canonicalDb.output);
    bootstrap(psql, port, "gg_rls_canonical");
    const authUsers = runPsql(
      psql,
      port,
      "gg_rls_canonical",
      "CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY);",
    );
    check("canonical auth.users stub created", authUsers.status === 0, authUsers.output);
    const canonicalSchema = runPsql(
      psql,
      port,
      "gg_rls_canonical",
      `${fs.readFileSync(path.join(root, "schema.sql"), "utf8")}
       ALTER TABLE public.athlete_profiles ADD COLUMN IF NOT EXISTS contact_authorized boolean NOT NULL DEFAULT false;`,
    );
    check("canonical schema applied", canonicalSchema.status === 0, canonicalSchema.output);
    const canonicalBefore = runPsql(
      psql,
      port,
      "gg_rls_canonical",
      "SELECT string_agg(tablename || ':' || policyname, ',' ORDER BY tablename, policyname) FROM pg_policies WHERE schemaname = 'public';",
    );
    check("canonical policy inventory captured", canonicalBefore.status === 0 && canonicalBefore.output.includes("Schools directory is viewable by authenticated users"), canonicalBefore.output.trim());
    const canonicalSeed = runPsql(
      psql,
      port,
      "gg_rls_canonical",
      `GRANT SELECT, UPDATE ON TABLE public.schools TO authenticated;
       INSERT INTO auth.users (id) VALUES
         ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
         ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
       INSERT INTO public.users (id, role, first_name, last_name, email)
       VALUES
         ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'compliance_officer', 'Officer', 'Fixture', 'officer@example.invalid'),
         ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'hs_athlete', 'Athlete', 'Fixture', 'athlete@example.invalid');
       INSERT INTO public.schools (school_id, institution_name, tier)
       VALUES ('cfbd-canonical', 'Canonical Program', 'FCS');`,
    );
    check("canonical runtime users seeded", canonicalSeed.status === 0, canonicalSeed.output);
    const canonicalMigration = runPsql(psql, port, "gg_rls_canonical", migration);
    check("canonical schema migration completes", canonicalMigration.status === 0, canonicalMigration.output);
    const canonicalLeft = runPsql(
      psql,
      port,
      "gg_rls_canonical",
      `SELECT count(*) FROM pg_policies
       WHERE schemaname = 'public'
         AND (
           coalesce(qual, '') ~ 'users\\.role'
           OR coalesce(with_check, '') ~ 'users\\.role'
           OR coalesce(qual, '') ~ 'FROM[[:space:]]+(public\\.)?users([^a-z0-9_]|$)'
           OR coalesce(with_check, '') ~ 'FROM[[:space:]]+(public\\.)?users([^a-z0-9_]|$)'
         );`,
    );
    check("canonical rewrite leaves no unaliased users.role policy", canonicalLeft.output.trim() === "0", canonicalLeft.output.trim());
    const canonicalAny = runPsql(
      psql,
      port,
      "gg_rls_canonical",
      `SELECT coalesce(qual, '') FROM pg_policies
       WHERE tablename = 'scholarship_offers'
         AND policyname = 'Athletes or college staff can update scholarship offers';`,
    );
    check(
      "canonical ANY role policy rewrites through users_own_authorization",
      canonicalAny.output.includes("users_own_authorization") && canonicalAny.output.includes("::text"),
      canonicalAny.output.trim(),
    );
    const canonicalSchools = runPsql(
      psql,
      port,
      "gg_rls_canonical",
      `SELECT coalesce(qual, '') FROM pg_policies
       WHERE tablename = 'schools' AND policyname = 'Compliance officers can insert/update schools';`,
    );
    check(
      "canonical schools policy rewrites unaliased FROM users WHERE",
      canonicalSchools.output.includes("users_own_authorization") && canonicalSchools.output.includes("WHERE"),
      canonicalSchools.output.trim(),
    );
    const officerRead = runPsql(
      psql,
      port,
      "gg_rls_canonical",
      `SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false);
       SET ROLE authenticated;
       SELECT count(*) FROM public.schools;`,
    );
    check("canonical officer can read the schools directory after rewrite", officerRead.status === 0 && officerRead.output.trim().endsWith("1"), officerRead.output.trim());
    const athleteSchoolsWrite = runPsql(
      psql,
      port,
      "gg_rls_canonical",
      `SELECT set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', false);
       SET ROLE authenticated;
       UPDATE public.schools SET institution_name = 'Hijacked' WHERE school_id = 'cfbd-canonical';
       SELECT institution_name FROM public.schools WHERE school_id = 'cfbd-canonical';`,
    );
    check(
      "canonical athlete cannot update schools through the rewritten officer policy",
      !athleteSchoolsWrite.output.includes("Hijacked"),
      athleteSchoolsWrite.output.trim(),
    );
    const canonicalRollback = runPsql(psql, port, "gg_rls_canonical", rollbackSql);
    const canonicalAfter = runPsql(
      psql,
      port,
      "gg_rls_canonical",
      "SELECT string_agg(tablename || ':' || policyname, ',' ORDER BY tablename, policyname) FROM pg_policies WHERE schemaname = 'public';",
    );
    const viewable = runPsql(
      psql,
      port,
      "gg_rls_canonical",
      "SELECT count(*) FROM pg_policies WHERE tablename = 'schools' AND policyname = 'Schools directory is viewable by authenticated users';",
    );
    check(
      "canonical rollback restores the full pre-apply policy inventory",
      canonicalRollback.status === 0
        && canonicalAfter.output.trim().split(",").sort().join(",") === canonicalBefore.output.trim().split(",").sort().join(",")
        && viewable.output.trim() === "1",
      `${canonicalRollback.output.trim()} before=${canonicalBefore.output.trim()} after=${canonicalAfter.output.trim()}`,
    );
    const canonicalRestored = runPsql(
      psql,
      port,
      "gg_rls_canonical",
      `SELECT coalesce(qual, '') FROM pg_policies
       WHERE tablename = 'schools' AND policyname = 'Compliance officers can insert/update schools';`,
    );
    check(
      "canonical rollback restores the schools users.role policy",
      canonicalRollback.status === 0 && canonicalRestored.output.includes("users") && !canonicalRestored.output.includes("users_own_authorization"),
      `${canonicalRollback.output.trim()} ${canonicalRestored.output.trim()}`,
    );

    const publicDb = runPsql(psql, port, "postgres", "CREATE DATABASE gg_rls_public;");
    check("public-policy database created", publicDb.status === 0, publicDb.output);
    bootstrap(psql, port, "gg_rls_public");
    const publicSchema = runPsql(psql, port, "gg_rls_public", COMPOSITE_DDL);
    check("public-policy composite schema applied", publicSchema.status === 0, publicSchema.output);
    const publicPolicySeed = runPsql(
      psql,
      port,
      "gg_rls_public",
      `CREATE POLICY fixture_public_role ON public.college_coaches AS RESTRICTIVE FOR SELECT TO PUBLIC
         USING (EXISTS (SELECT 1 FROM public.users WHERE users.id = auth.uid() AND users.role = 'COMPLIANCE_OFFICER'::user_role));`,
    );
    check("public-policy users.role policy seeded", publicPolicySeed.status === 0, publicPolicySeed.output);
    const publicApply = runPsql(psql, port, "gg_rls_public", migration);
    check(
      "TO PUBLIC users.role rewrite aborts",
      publicApply.status !== 0 && publicApply.output.includes("TO PUBLIC"),
      publicApply.output.trim(),
    );

    const commaDb = runPsql(psql, port, "postgres", "CREATE DATABASE gg_rls_comma;");
    check("comma-join database created", commaDb.status === 0, commaDb.output);
    bootstrap(psql, port, "gg_rls_comma");
    check("comma-join schema applied", runPsql(psql, port, "gg_rls_comma", COMPOSITE_DDL).status === 0);
    const commaSeed = runPsql(
      psql,
      port,
      "gg_rls_comma",
      `CREATE POLICY users_comma_role ON public.college_coaches AS RESTRICTIVE FOR SELECT TO authenticated
         USING (EXISTS (SELECT 1 FROM public.users, public.schools s WHERE users.id = auth.uid() AND users.role = 'COMPLIANCE_OFFICER'::user_role AND s.school_id = college_coaches.school_id));`,
    );
    check("comma-join users policy seeded", commaSeed.status === 0, commaSeed.output);
    const commaApply = runPsql(psql, port, "gg_rls_comma", migration);
    const commaApplied = runPsql(psql, port, "gg_rls_comma", "SELECT coalesce((SELECT applied::text FROM public.gridiron_rls_apply_state LIMIT 1), 'missing');");
    check(
      "comma-join users rewrite aborts and does not mark applied",
      commaApply.status !== 0 && commaApplied.output.trim() !== "true" && commaApplied.output.trim() !== "t",
      `${commaApply.output.trim()} applied=${commaApplied.output.trim()}`,
    );

    const hangDb = runPsql(psql, port, "postgres", "CREATE DATABASE gg_rls_hang;");
    check("hanging comma-join database created", hangDb.status === 0, hangDb.output);
    bootstrap(psql, port, "gg_rls_hang");
    check("hanging comma-join schema applied", runPsql(psql, port, "gg_rls_hang", COMPOSITE_DDL).status === 0);
    const hangSeed = runPsql(
      psql,
      port,
      "gg_rls_hang",
      `CREATE POLICY users_hang_role ON public.college_coaches AS RESTRICTIVE FOR SELECT TO authenticated
         USING (EXISTS (SELECT 1 FROM public.schools s, public.users u WHERE u.id = auth.uid() AND u.role = 'COMPLIANCE_OFFICER'::user_role AND s.school_id = college_coaches.school_id));`,
    );
    check("hanging comma-join users policy seeded", hangSeed.status === 0, hangSeed.output);
    const hangApply = runPsql(
      psql,
      port,
      "gg_rls_hang",
      "SET statement_timeout = '3s';\n" + migration,
    );
    const hangApplied = runPsql(psql, port, "gg_rls_hang", "SELECT coalesce((SELECT applied::text FROM public.gridiron_rls_apply_state LIMIT 1), 'missing');");
    check(
      "aliased comma-join users rewrite aborts under timeout guard",
      hangApply.status !== 0
        && !/timeout|canceling statement/i.test(hangApply.output)
        && hangApply.output.includes("comma-join")
        && hangApplied.output.trim() !== "t"
        && hangApplied.output.trim() !== "true",
      `${hangApply.output.trim()} applied=${hangApplied.output.trim()}`,
    );

    const aliasDb = runPsql(psql, port, "postgres", "CREATE DATABASE gg_rls_alias;");
    check("non-role alias database created", aliasDb.status === 0, aliasDb.output);
    bootstrap(psql, port, "gg_rls_alias");
    check("non-role alias schema applied", runPsql(psql, port, "gg_rls_alias", COMPOSITE_DDL).status === 0);
    const aliasSeed = runPsql(
      psql,
      port,
      "gg_rls_alias",
      `CREATE POLICY users_alias_email ON public.college_coaches AS RESTRICTIVE FOR SELECT TO authenticated
         USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.email IS NOT NULL AND u.role = 'COMPLIANCE_OFFICER'::user_role));`,
    );
    check("non-role alias policy seeded", aliasSeed.status === 0, aliasSeed.output);
    const aliasApply = runPsql(psql, port, "gg_rls_alias", migration);
    check(
      "rewrite aborts when an alias keeps a non-role column",
      aliasApply.status !== 0 && aliasApply.output.includes("non-role"),
      aliasApply.output.trim(),
    );

    const anonDb = runPsql(psql, port, "postgres", "CREATE DATABASE gg_rls_anon;");
    check("anon-role database created", anonDb.status === 0, anonDb.output);
    bootstrap(psql, port, "gg_rls_anon");
    check("anon-role schema applied", runPsql(psql, port, "gg_rls_anon", COMPOSITE_DDL).status === 0);
    const anonSeed = runPsql(
      psql,
      port,
      "gg_rls_anon",
      `CREATE POLICY users_anon_role ON public.college_coaches AS RESTRICTIVE FOR SELECT TO anon
         USING (EXISTS (SELECT 1 FROM public.users WHERE users.id = auth.uid() AND users.role = 'COMPLIANCE_OFFICER'::user_role));`,
    );
    check("anon users.role policy seeded", anonSeed.status === 0, anonSeed.output);
    const anonApply = runPsql(psql, port, "gg_rls_anon", migration);
    const anonGrant = runPsql(psql, port, "gg_rls_anon", "SELECT has_function_privilege('anon', 'public.users_own_authorization()', 'EXECUTE');");
    check(
      "rewritten TO anon policy can execute users_own_authorization",
      anonApply.status === 0 && anonGrant.output.trim() === "t",
      `${anonApply.output.trim()} grant=${anonGrant.output.trim()}`,
    );

    const authRoleDb = runPsql(psql, port, "postgres", "CREATE DATABASE gg_rls_authrole;");
    check("auth.role database created", authRoleDb.status === 0, authRoleDb.output);
    bootstrap(psql, port, "gg_rls_authrole");
    check("auth.role schema applied", runPsql(psql, port, "gg_rls_authrole", COMPOSITE_DDL).status === 0);
    const authRoleSeed = runPsql(
      psql,
      port,
      "gg_rls_authrole",
      `CREATE SCHEMA IF NOT EXISTS auth;
       CREATE OR REPLACE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'authenticated'::text $$;
       CREATE POLICY auth_role_and_users ON public.schools AS RESTRICTIVE FOR SELECT TO authenticated
         USING (auth.role() = 'authenticated' AND EXISTS (
           SELECT 1 FROM public.users WHERE users.id = auth.uid() AND users.role = 'COMPLIANCE_OFFICER'::user_role
         ));`,
    );
    check("auth.role users policy seeded", authRoleSeed.status === 0, authRoleSeed.output);
    const authRoleApply = runPsql(psql, port, "gg_rls_authrole", migration);
    check(
      "auth.role is not a false-positive leftover users.role abort",
      authRoleApply.status === 0,
      authRoleApply.output.trim(),
    );

    const onlyDb = runPsql(psql, port, "postgres", "CREATE DATABASE gg_rls_only;");
    check("ONLY users database created", onlyDb.status === 0, onlyDb.output);
    bootstrap(psql, port, "gg_rls_only");
    check("ONLY users schema applied", runPsql(psql, port, "gg_rls_only", COMPOSITE_DDL).status === 0);
    const onlySeed = runPsql(
      psql,
      port,
      "gg_rls_only",
      `CREATE POLICY users_only_role ON public.college_coaches AS RESTRICTIVE FOR SELECT TO authenticated
         USING (EXISTS (SELECT 1 FROM ONLY public.users u WHERE u.id = auth.uid() AND u.role = 'COMPLIANCE_OFFICER'::user_role));`,
    );
    check("ONLY users.role policy seeded", onlySeed.status === 0, onlySeed.output);
    const onlyApply = runPsql(psql, port, "gg_rls_only", migration);
    const onlyQual = runPsql(
      psql,
      port,
      "gg_rls_only",
      "SELECT coalesce(qual, '') FROM pg_policies WHERE tablename = 'college_coaches' AND policyname = 'users_only_role';",
    );
    const onlyApplied = runPsql(psql, port, "gg_rls_only", "SELECT coalesce((SELECT applied FROM public.gridiron_rls_apply_state LIMIT 1)::text, 'missing');");
    check(
      "ONLY users.role is rewritten and applied only when clean",
      onlyApply.status === 0 &&
        onlyQual.output.includes("users_own_authorization") &&
        !/\bu\.role\b/.test(onlyQual.output) &&
        onlyApplied.output.trim() === "true",
      `${onlyApply.output.trim()} qual=${onlyQual.output.trim()} applied=${onlyApplied.output.trim()}`,
    );

    const otherSchemaDb = runPsql(psql, port, "postgres", "CREATE DATABASE gg_rls_otherschema;");
    check("other-schema users database created", otherSchemaDb.status === 0, otherSchemaDb.output);
    bootstrap(psql, port, "gg_rls_otherschema");
    check("other-schema users schema applied", runPsql(psql, port, "gg_rls_otherschema", COMPOSITE_DDL).status === 0);
    const otherSchemaSeed = runPsql(
      psql,
      port,
      "gg_rls_otherschema",
      `CREATE SCHEMA IF NOT EXISTS other;
       CREATE TABLE IF NOT EXISTS other.users (id uuid PRIMARY KEY, role text);
       CREATE POLICY other_schema_users_role ON public.college_coaches AS RESTRICTIVE FOR SELECT TO authenticated
         USING (EXISTS (SELECT 1 FROM other.users u WHERE u.id = auth.uid() AND u.role = 'COMPLIANCE_OFFICER'));`,
    );
    check("other-schema users.role policy seeded", otherSchemaSeed.status === 0, otherSchemaSeed.output);
    const otherSchemaApply = runPsql(psql, port, "gg_rls_otherschema", migration);
    const otherSchemaApplied = runPsql(
      psql,
      port,
      "gg_rls_otherschema",
      "SELECT coalesce((SELECT applied FROM public.gridiron_rls_apply_state LIMIT 1)::text, 'missing');",
    );
    check(
      "other-schema users.role leftover aborts without marking applied",
      otherSchemaApply.status !== 0 && otherSchemaApplied.output.trim() !== "true",
      `${otherSchemaApply.output.trim()} applied=${otherSchemaApplied.output.trim()}`,
    );

    const bothKeyDb = runPsql(psql, port, "postgres", "CREATE DATABASE gg_rls_bothkey;");
    check("both-column consent database created", bothKeyDb.status === 0, bothKeyDb.output);
    bootstrap(psql, port, "gg_rls_bothkey");
    check("both-column consent schema applied", runPsql(psql, port, "gg_rls_bothkey", COMPOSITE_DDL).status === 0);
    const bothKeyColumns = runPsql(
      psql,
      port,
      "gg_rls_bothkey",
      `ALTER TABLE public.athlete_profiles ADD COLUMN athlete_id text;
       UPDATE public.athlete_profiles
         SET athlete_id = '11111111-1111-1111-1111-111111111111'
         WHERE user_id = '11111111-1111-1111-1111-111111111111';
       INSERT INTO public.users (id, role, first_name, last_name, email, phone, date_of_birth)
         VALUES ('22222222-2222-2222-2222-222222222222', 'ATHLETE', 'Other', 'Athlete', 'other@example.invalid', NULL, NULL);
       INSERT INTO public.athlete_profiles (user_id, athlete_id, first_name, last_name, contact_authorized)
         VALUES ('22222222-2222-2222-2222-222222222222', 'cross-row-key', 'B', 'Two', FALSE);`,
    );
    check("both-column consent fixture prepared", bothKeyColumns.status === 0, bothKeyColumns.output.trim());
    const bothKeyApply = runPsql(psql, port, "gg_rls_bothkey", migration);
    check("both-column consent migration completes", bothKeyApply.status === 0, bothKeyApply.output.trim());
    const bothKeyDual = runPsql(
      psql,
      port,
      "gg_rls_bothkey",
      `INSERT INTO public.parental_consents (
         athlete_id, parent_name, parent_email, relationship, coppa_consent, messaging_consent, biometric_consent, digital_signature
       ) VALUES (
         '11111111-1111-1111-1111-111111111111', 'Parent', 'parent@example.invalid', 'MOTHER', TRUE, TRUE, TRUE, 'Parent'
       );
       SELECT contact_authorized FROM public.athlete_profiles WHERE user_id = '11111111-1111-1111-1111-111111111111';`,
    );
    check(
      "dual-key same-row COPPA consent flips the single matching profile",
      bothKeyDual.status === 0 && bothKeyDual.output.trim().endsWith("t"),
      bothKeyDual.output.trim(),
    );
    const bothKeyConflict = runPsql(
      psql,
      port,
      "gg_rls_bothkey",
      `UPDATE public.athlete_profiles
         SET athlete_id = '11111111-1111-1111-1111-111111111111'
         WHERE user_id = '22222222-2222-2222-2222-222222222222';
       INSERT INTO public.parental_consents (
         athlete_id, parent_name, parent_email, relationship, coppa_consent, messaging_consent, biometric_consent, digital_signature
       ) VALUES (
         '11111111-1111-1111-1111-111111111111', 'Parent Two', 'parent2@example.invalid', 'FATHER', TRUE, TRUE, TRUE, 'Parent Two'
       );`,
    );
    check(
      "cross-row dual-key consent still refuses ambiguous matches",
      bothKeyConflict.status !== 0 && /matched/.test(bothKeyConflict.output),
      bothKeyConflict.output.trim(),
    );

    const missingDb = runPsql(psql, port, "postgres", "CREATE DATABASE gg_rls_missing;");
    check("missing-snapshot database created", missingDb.status === 0, missingDb.output);
    bootstrap(psql, port, "gg_rls_missing");
    const missingSchema = runPsql(
      psql,
      port,
      "gg_rls_missing",
      `${leanSchema}\nALTER TABLE public.athlete_profiles ADD COLUMN contact_authorized boolean NOT NULL DEFAULT false;`,
    );
    check("missing-snapshot lean schema applied", missingSchema.status === 0, missingSchema.output);
    const missingApply = runPsql(psql, port, "gg_rls_missing", migration);
    check("missing-snapshot migration completes", missingApply.status === 0, missingApply.output);
    const dropSnap = runPsql(
      psql,
      port,
      "gg_rls_missing",
      "DROP TABLE public.gridiron_rls_privilege_snapshot; DROP TABLE public.gridiron_rls_policy_snapshot;",
    );
    check("snapshot tables removed before refused rollback", dropSnap.status === 0, dropSnap.output);
    const refused = runPsql(psql, port, "gg_rls_missing", rollbackSql);
    const triggerKept = runPsql(
      psql,
      port,
      "gg_rls_missing",
      "SELECT count(*) FROM pg_trigger WHERE tgname = 'trg_guard_contact_authorized_insert';",
    );
    check(
      "rollback refuses a missing snapshot before dropping contact guards",
      refused.status !== 0 && triggerKept.output.trim() === "1",
      `${refused.output.trim()} trigger=${triggerKept.output.trim()}`,
    );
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
