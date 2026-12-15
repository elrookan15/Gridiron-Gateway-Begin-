/**
 * Server-only Postgres writer for production `schools` + `college_coaches`.
 * Never import from the Vite SPA — service role must stay off the bundle.
 */
import type { CanonicalProgramRecord, DatabaseCoach, DatabaseSchool } from "../types";
import { toDatabaseSchool } from "../types";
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
  const { data, error } = await client.from("college_coaches").select("coach_id, school_id");
  if (error) return { ok: false, coaches: [], error: error.message };
  const coaches = (data ?? [])
    .filter((row) => typeof row.coach_id === "string" && typeof row.school_id === "string")
    .map((row) => ({ coachId: String(row.coach_id), schoolId: String(row.school_id) }));
  return { ok: true, coaches };
}

export async function listTrustedDirectoryLocks(): Promise<{ ok: boolean; locks: { id: string; dataSource: string }[]; error?: string }> {
  const client = getServiceRoleClient();
  if (!client) return { ok: false, locks: [], error: "SUPABASE_SERVICE_ROLE_KEY unset — trusted locks were not read." };
  const backfill = await backfillTrustedDirectoryLocks();
  if (!backfill.ok) return { ok: false, locks: [], error: backfill.error };
  const { data, error } = await client.from("directory_trusted_locks").select("school_id, data_source");
  if (error) return { ok: false, locks: [], error: error.message };
  const locks = (data ?? [])
    .filter((row) => typeof row.school_id === "string" && typeof row.data_source === "string")
    .map((row) => ({ id: String(row.school_id), dataSource: String(row.data_source) }));
  return { ok: true, locks };
}

async function backfillTrustedDirectoryLocks(): Promise<DirectoryPersistResult> {
  const client = getServiceRoleClient();
  if (!client) {
    return { ok: false, upserted: 0, error: "SUPABASE_SERVICE_ROLE_KEY unset — trusted locks were not backfilled." };
  }
  const existing = await client.from("directory_trusted_locks").select("school_id").limit(1);
  if (existing.error) return { ok: false, upserted: 0, error: existing.error.message };
  if ((existing.data ?? []).length > 0) return { ok: true, upserted: 0 };

  const locks: { school_id: string; data_source: string; updated_at: string }[] = [];
  const stamped = new Date().toISOString();
  if (await relationExists("program_directory")) {
    const programs = await client.from("program_directory").select("id, data_source");
    if (programs.error) return { ok: false, upserted: 0, error: programs.error.message };
    for (const row of programs.data ?? []) {
      const source = String(row.data_source ?? "");
      if (source === "cfbd" || source === "cfbd_api" || source === "sidearm_scrape") {
        locks.push({ school_id: String(row.id), data_source: source === "cfbd_api" ? "cfbd" : source, updated_at: stamped });
      }
    }
  }
  if (locks.length === 0) return { ok: true, upserted: 0 };
  const { error } = await client.from("directory_trusted_locks").upsert(locks, { onConflict: "school_id" });
  if (error) return { ok: false, upserted: 0, error: error.message };
  return { ok: true, upserted: locks.length };
}

async function relationExists(table: string): Promise<boolean> {
  const client = getServiceRoleClient();
  if (!client) return false;
  const { error } = await client.from(table).select("*").limit(1);
  return !error;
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
