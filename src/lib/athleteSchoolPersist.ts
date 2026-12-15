/**
 * Server-only athlete-to-school bindings.
 * Consent and telemetry tenant checks read this after a process restart.
 */
import { getServiceRoleClient, type PersistResult } from "./supabaseAdmin";

export async function persistAthleteSchoolBinding(
  athleteId: string,
  schoolId: string,
): Promise<PersistResult> {
  const client = getServiceRoleClient();
  if (!client) {
    return { ok: false, upserted: 0, error: "SUPABASE_SERVICE_ROLE_KEY unset — athlete school RAM only." };
  }
  const { error } = await client.from("athlete_school_bindings").upsert({
    athlete_id: athleteId,
    school_id: schoolId,
    updated_at: new Date().toISOString(),
  });
  if (error) return { ok: false, upserted: 0, error: error.message };
  return { ok: true, upserted: 1 };
}

export async function fetchAthleteSchoolBinding(athleteId: string): Promise<string | null> {
  const client = getServiceRoleClient();
  if (!client) return null;
  const { data, error } = await client
    .from("athlete_school_bindings")
    .select("school_id")
    .eq("athlete_id", athleteId)
    .maybeSingle();
  if (error || !data || typeof data.school_id !== "string" || !data.school_id.trim()) return null;
  return data.school_id.trim();
}
