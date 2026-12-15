/**
 * Server-only parent-consent attestation persistence.
 * Officer attestations are not parental_consents signature rows.
 */
import { getServiceRoleClient, type PersistResult } from "./supabaseAdmin";

export interface ParentConsentAttestation {
  id: string;
  athleteId: string;
  schoolId: string;
  athleteAge?: number;
  minorSafetyStatus: string;
  consentScope: string[];
  revokedAt?: string | null;
  expiresAt?: string | null;
  timestamp: string;
}

export async function persistParentConsentAttestation(
  record: ParentConsentAttestation,
): Promise<PersistResult> {
  const client = getServiceRoleClient();
  if (!client) {
    return { ok: false, upserted: 0, error: "SUPABASE_SERVICE_ROLE_KEY unset — consent RAM only." };
  }
  const { error } = await client.from("parent_consent_attestations").upsert({
    id: record.id,
    athlete_id: record.athleteId,
    school_id: record.schoolId,
    athlete_age: record.athleteAge ?? null,
    minor_safety_status: record.minorSafetyStatus,
    consent_scope: record.consentScope,
    revoked_at: record.revokedAt ?? null,
    expires_at: record.expiresAt ?? null,
    created_at: record.timestamp,
  });
  if (error) return { ok: false, upserted: 0, error: error.message };
  return { ok: true, upserted: 1 };
}

export async function revokeParentConsentAttestations(
  athleteId: string,
  schoolId: string,
  revokedAt: string,
): Promise<PersistResult> {
  const client = getServiceRoleClient();
  if (!client) {
    return { ok: false, upserted: 0, error: "SUPABASE_SERVICE_ROLE_KEY unset — consent revocation was not persisted." };
  }
  const { data, error } = await client
    .from("parent_consent_attestations")
    .update({ revoked_at: revokedAt })
    .eq("athlete_id", athleteId)
    .eq("school_id", schoolId)
    .is("revoked_at", null)
    .select("id");
  if (error) return { ok: false, upserted: 0, error: error.message };
  return { ok: true, upserted: data?.length ?? 0 };
}

export async function listParentConsentAttestations(): Promise<ParentConsentAttestation[]> {
  const client = getServiceRoleClient();
  if (!client) return [];
  const { data, error } = await client
    .from("parent_consent_attestations")
    .select("id, athlete_id, school_id, athlete_age, minor_safety_status, consent_scope, revoked_at, expires_at, created_at");
  if (error || !data) return [];
  return data.map((row) => ({
    id: String(row.id),
    athleteId: String(row.athlete_id),
    schoolId: String(row.school_id),
    athleteAge: typeof row.athlete_age === "number" ? row.athlete_age : undefined,
    minorSafetyStatus: String(row.minor_safety_status),
    consentScope: Array.isArray(row.consent_scope) ? row.consent_scope.map(String) : [],
    revokedAt: row.revoked_at ? String(row.revoked_at) : null,
    expiresAt: row.expires_at ? String(row.expires_at) : null,
    timestamp: String(row.created_at),
  }));
}
