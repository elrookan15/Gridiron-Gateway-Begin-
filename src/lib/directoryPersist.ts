/**
 * Server-only Postgres writer for production `schools` + `college_coaches`.
 * Never import from the Vite SPA — service role must stay off the bundle.
 */
import type { CanonicalProgramRecord, DatabaseCoach, DatabaseSchool, DivisionTierEnum } from "../types";
import { toDatabaseSchool } from "../types";
import { isTrustedDirectoryLockSource } from "../apiAuthorization";
import { tierToCollegeDivision } from "./directoryMappers";
import {
  getServiceRoleClient,
  isServiceRoleConfigured,
  type PersistResult,
} from "./supabaseAdmin";

export function isDirectoryPostgresConfigured(): boolean {
  return isServiceRoleConfigured();
}

export type DirectoryPersistResult = PersistResult;

function toSchoolInsert(school: DatabaseSchool): Record<string, unknown> {
  return {
    school_id: school.schoolId,
    institution_name: school.institutionName,
    mascot: school.mascot,
    abbreviation: school.abbreviation,
    tier: school.tier,
    conference: school.conference,
    city: school.city,
    state: school.state,
    primary_color: school.primaryColor,
    secondary_color: school.secondaryColor,
    stadium_capacity: school.stadiumCapacity,
    last_synced_at: school.lastSyncedAt,
  };
}

function toCoachInsert(coach: DatabaseCoach): Record<string, unknown> {
  const row: Record<string, unknown> = {
    school_id: coach.schoolId,
    full_name: coach.fullName,
    title: coach.title,
    email: coach.email,
    office_phone: coach.officePhone,
    twitter_handle: coach.twitterHandle,
    source_url: coach.sourceUrl,
    last_verified_at: coach.lastVerifiedAt,
  };
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(coach.coachId)) {
    row.coach_id = coach.coachId;
  }
  return row;
}

export async function persistProgramsToPostgres(
  programs: CanonicalProgramRecord[],
): Promise<DirectoryPersistResult> {
  const client = getServiceRoleClient();
  if (!client) {
    return {
      ok: false,
      upserted: 0,
      error: "SUPABASE_SERVICE_ROLE_KEY unset — directory RAM mirror only.",
    };
  }
  if (programs.length === 0) {
    return { ok: true, upserted: 0 };
  }

  const rows = programs.map((p) => toSchoolInsert(toDatabaseSchool(p)));
  const { error } = await client.from("schools").upsert(rows, { onConflict: "school_id" });
  if (error) {
    return { ok: false, upserted: 0, error: error.message };
  }
  return { ok: true, upserted: rows.length };
}

export async function listDirectoryCoaches(): Promise<{ ok: boolean; coaches: { coachId: string; schoolId: string }[]; error?: string }> {
  const client = getServiceRoleClient();
  if (!client) return { ok: false, coaches: [], error: "SUPABASE_SERVICE_ROLE_KEY unset — directory coaches were not read." };
  const listed = await selectDirectoryRows("college_coaches", "coach_id, school_id", "school_id");
  if (!listed.ok) return { ok: false, coaches: [], error: listed.error };
  const data = listed.rows;
  const coaches = data
    .filter((row) => typeof row.coach_id === "string" && typeof row.school_id === "string")
    .map((row) => ({ coachId: String(row.coach_id), schoolId: String(row.school_id) }));
  return { ok: true, coaches };
}

export async function listTrustedDirectoryLocks(): Promise<{ ok: boolean; locks: { id: string; dataSource: string }[]; error?: string }> {
  const client = getServiceRoleClient();
  if (!client) return { ok: false, locks: [], error: "SUPABASE_SERVICE_ROLE_KEY unset — trusted locks were not read." };
  const backfill = await backfillTrustedDirectoryLocks();
  if (!backfill.ok) return { ok: false, locks: [], error: backfill.error };
  const listedLocks = await selectDirectoryRows("directory_trusted_locks", "school_id, data_source", "school_id");
  if (!listedLocks.ok) return { ok: false, locks: [], error: listedLocks.error };
  const data = listedLocks.rows;
  const locks = data
    .filter((row) => typeof row.school_id === "string" && typeof row.data_source === "string")
    .map((row) => ({ id: String(row.school_id), dataSource: String(row.data_source) }));
  return { ok: true, locks };
}

async function backfillTrustedDirectoryLocks(): Promise<DirectoryPersistResult> {
  const client = getServiceRoleClient();
  if (!client) {
    return { ok: false, upserted: 0, error: "SUPABASE_SERVICE_ROLE_KEY unset — trusted locks were not backfilled." };
  }
  const existing = await selectDirectoryRows("directory_trusted_locks", "school_id", "school_id");
  if (!existing.ok) return { ok: false, upserted: 0, error: existing.error };
  const locked = new Set(existing.rows.map((row) => String(row.school_id)));

  const locks: { school_id: string; data_source: string; updated_at: string }[] = [];
  const stamped = new Date().toISOString();
  const programState = await relationState("program_directory");
  if (programState === "unreadable") {
    return { ok: false, upserted: 0, error: "program_directory was unreadable; trusted lock backfill refused." };
  }
  let trustedProgramRows = 0;
  if (programState === "present") {
    const programs = await selectDirectoryRows("program_directory", "id, data_source", "id");
    if (!programs.ok) return { ok: false, upserted: 0, error: programs.error };
    for (const row of programs.rows) {
      const source = String(row.data_source ?? "");
      if (!isTrustedDirectoryLockSource(source) || source === "schools") continue;
      trustedProgramRows += 1;
      const schoolId = String(row.id);
      if (!locked.has(schoolId)) {
        locks.push({ school_id: schoolId, data_source: source === "cfbd_api" ? "cfbd" : source, updated_at: stamped });
      }
    }
  }
  const schoolsState = await relationState("schools");
  if (schoolsState === "unreadable") {
    return { ok: false, upserted: 0, error: "schools was unreadable; trusted lock backfill refused." };
  }
  let schoolRows = 0;
  if (schoolsState === "present" && (programState === "missing" || trustedProgramRows === 0)) {
    const schools = await selectDirectoryRows("schools", "school_id", "school_id");
    if (!schools.ok) return { ok: false, upserted: 0, error: schools.error };
    schoolRows = schools.rows.length;
    for (const row of schools.rows) {
      const schoolId = String(row.school_id ?? "");
      if (!schoolId || locked.has(schoolId)) continue;
      locks.push({ school_id: schoolId, data_source: "schools", updated_at: stamped });
    }
  }
  if (programState === "missing" && schoolsState === "missing" && locked.size === 0) {
    return { ok: false, upserted: 0, error: "trusted directory source was missing; lock backfill refused." };
  }
  if (trustedProgramRows === 0 && schoolRows > 0 && locks.length === 0 && locked.size === 0) {
    return { ok: false, upserted: 0, error: "schools were populated and no trusted lock was produced; lock backfill refused." };
  }
  if (programState !== "missing" && trustedProgramRows === 0 && schoolRows === 0 && locked.size === 0 && schoolsState === "present") {
    const schools = await selectDirectoryRows("schools", "school_id", "school_id");
    if (!schools.ok) return { ok: false, upserted: 0, error: schools.error };
    if (schools.rows.length > 0) {
      return { ok: false, upserted: 0, error: "program_directory had no trusted rows while schools were populated; lock backfill refused." };
    }
  }
  if (locks.length === 0) return { ok: true, upserted: 0 };
  const { error } = await client.from("directory_trusted_locks").upsert(locks, { onConflict: "school_id" });
  if (error) return { ok: false, upserted: 0, error: error.message };
  return { ok: true, upserted: locks.length };
}

async function selectDirectoryRows(
  table: string,
  columns: string,
  orderColumn: string,
): Promise<{ ok: boolean; rows: Record<string, unknown>[]; error?: string }> {
  const client = getServiceRoleClient();
  if (!client) return { ok: false, rows: [], error: "SUPABASE_SERVICE_ROLE_KEY unset — directory rows were not read." };
  const rows: Record<string, unknown>[] = [];
  const pageSize = 500;
  for (let from = 0; from < 100_000; from += pageSize) {
    const { data, error } = await client.from(table).select(columns).order(orderColumn, { ascending: true }).range(from, from + pageSize - 1);
    if (error) return { ok: false, rows: [], error: error.message };
    const page = (data ?? []) as unknown as Record<string, unknown>[];
    rows.push(...page);
    if (page.length < pageSize) return { ok: true, rows };
  }
  return { ok: false, rows: [], error: `${table} list exceeded the page ceiling.` };
}

const KNOWN_SCHOOL_TIERS = new Set<string>([
  "FBS_POWER_4",
  "FBS_GROUP_OF_5",
  "FCS",
  "D2",
  "D3",
  "NAIA",
  "JUCO",
  "PREP",
]);

export async function fetchSchoolDivision(schoolId: string): Promise<string | null> {
  const client = getServiceRoleClient();
  if (!client || !schoolId) return null;
  const { data, error } = await client.from("schools").select("tier").eq("school_id", schoolId).maybeSingle();
  if (error || !data || typeof data.tier !== "string") return null;
  if (!KNOWN_SCHOOL_TIERS.has(data.tier)) return null;
  return tierToCollegeDivision(data.tier as DivisionTierEnum);
}

async function relationState(table: string): Promise<"present" | "missing" | "unreadable"> {
  const client = getServiceRoleClient();
  if (!client) return "unreadable";
  const { error } = await client.from(table).select("*").limit(1);
  if (!error) return "present";
  const message = error.message ?? "";
  if (/does not exist|schema cache|Could not find the table|PGRST205|42P01/i.test(message)) return "missing";
  return "unreadable";
}

export async function persistTrustedDirectoryLocks(
  locks: readonly { id: string; dataSource: string }[],
): Promise<DirectoryPersistResult> {
  const client = getServiceRoleClient();
  if (!client) {
    return { ok: false, upserted: 0, error: "SUPABASE_SERVICE_ROLE_KEY unset — trusted lock RAM only." };
  }
  if (locks.length === 0) return { ok: true, upserted: 0 };
  const { error } = await client.from("directory_trusted_locks").upsert(
    locks.map((lock) => ({
      school_id: lock.id,
      data_source: lock.dataSource,
      updated_at: new Date().toISOString(),
    })),
    { onConflict: "school_id" },
  );
  if (error) return { ok: false, upserted: 0, error: error.message };
  return { ok: true, upserted: locks.length };
}

export async function persistCoachesToPostgres(
  coaches: DatabaseCoach[],
): Promise<DirectoryPersistResult> {
  const client = getServiceRoleClient();
  if (!client) {
    return {
      ok: false,
      upserted: 0,
      error: "SUPABASE_SERVICE_ROLE_KEY unset — coaches RAM mirror only.",
    };
  }
  if (coaches.length === 0) {
    return { ok: true, upserted: 0 };
  }

  const withId = coaches.filter((c) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(c.coachId),
  );
  const withoutId = coaches.filter(
    (c) =>
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(c.coachId),
  );

  let upserted = 0;

  if (withId.length > 0) {
    const { error } = await client
      .from("college_coaches")
      .upsert(withId.map(toCoachInsert), { onConflict: "coach_id" });
    if (error) {
      return { ok: false, upserted, error: error.message };
    }
    upserted += withId.length;
  }

  if (withoutId.length > 0) {
    const { error } = await client.from("college_coaches").insert(withoutId.map(toCoachInsert));
    if (error) {
      return { ok: false, upserted, error: error.message };
    }
    upserted += withoutId.length;
  }

  return { ok: true, upserted };
}
