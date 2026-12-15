/**
 * Server-only parent-consent attestation persistence.
 * Officer attestations are not parental_consents signature rows.
 */
import { normalizeSchoolClaim, schoolClaimsMatch } from "../apiAuthorization";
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
  const schoolId = normalizeSchoolClaim(record.schoolId);
  if (!schoolId) return { ok: false, upserted: 0, error: "consent school id was empty." };
  const { error } = await client.from("parent_consent_attestations").upsert({
    id: record.id,
    athlete_id: record.athleteId,
    school_id: schoolId,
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
  const listed = await listParentConsentAttestationsResult();
  if (!listed.ok) return { ok: false, upserted: 0, error: listed.error ?? "consent attestations were not readable." };
  const ids = listed.records
    .filter((record) => record.athleteId === athleteId && schoolClaimsMatch(record.schoolId, schoolId) && !record.revokedAt)
    .map((record) => record.id);
  if (ids.length === 0) return { ok: true, upserted: 0 };
  const { data, error } = await client
    .from("parent_consent_attestations")
    .update({ revoked_at: revokedAt })
    .in("id", ids)
    .is("revoked_at", null)
    .select("id");
  if (error) return { ok: false, upserted: 0, error: error.message };
  return { ok: true, upserted: data?.length ?? 0 };
}

export async function listParentConsentAttestations(): Promise<ParentConsentAttestation[]> {
  const listed = await listParentConsentAttestationsResult();
  return listed.ok ? listed.records : [];
}

export async function listParentConsentAttestationsResult(): Promise<{ ok: boolean; records: ParentConsentAttestation[]; error?: string }> {
  const client = getServiceRoleClient();
  if (!client) return { ok: false, records: [], error: "SUPABASE_SERVICE_ROLE_KEY unset — consent attestations were not read." };
  const rows: Record<string, unknown>[] = [];
  const pageSize = 500;
  for (let from = 0; from < 100_000; from += pageSize) {
    const { data, error } = await client
      .from("parent_consent_attestations")
      .select("id, athlete_id, school_id, athlete_age, minor_safety_status, consent_scope, revoked_at, expires_at, created_at")
      .order("created_at", { ascending: false })
      .range(from, from + pageSize - 1);
    if (error) return { ok: false, records: [], error: error.message };
    const page = (data ?? []) as unknown as Record<string, unknown>[];
    rows.push(...page);
    if (page.length < pageSize) {
      return {
        ok: true,
        records: rows.map((row) => ({
          id: String(row.id),
          athleteId: String(row.athlete_id),
          schoolId: String(row.school_id),
          athleteAge: typeof row.athlete_age === "number" ? row.athlete_age : undefined,
          minorSafetyStatus: String(row.minor_safety_status),
          consentScope: Array.isArray(row.consent_scope) ? row.consent_scope.map(String) : [],
          revokedAt: row.revoked_at ? String(row.revoked_at) : null,
          expiresAt: row.expires_at ? String(row.expires_at) : null,
          timestamp: String(row.created_at),
        })),
      };
    }
  }
  return { ok: false, records: [], error: "consent attestation list exceeded the page ceiling." };
}
