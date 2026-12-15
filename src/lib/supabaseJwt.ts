/**
 * Server-side Supabase access-token verification.
 * Uses the project URL and anon/publishable key only. Never the service role.
 */
import { createClient } from "@supabase/supabase-js";

export type SupabaseJwtResult =
  | { ok: true; userId: string; gatewayRole: string | null; schoolId: string | null }
  | { ok: false; reason: "unconfigured" | "invalid" };

function jwtVerifierConfig(): { url: string; anonKey: string } | null {
  const url = (process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? "").trim();
  const anonKey = (process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY ?? "").trim();
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

/**
 * Live school claim: app_metadata.school_id, a non-empty string.
 * Bare CFBD digits normalize to `cfbd-<digits>`. Any other string is kept exact.
 * user_metadata is not read.
 */
export function normalizeJwtSchoolId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) return `cfbd-${trimmed}`;
  const cfbd = /^cfbd-(\d+)$/i.exec(trimmed);
  if (cfbd) return `cfbd-${cfbd[1]}`;
  return trimmed;
}

export function isSupabaseJwtVerifierConfigured(): boolean {
  return jwtVerifierConfig() !== null;
}

export async function verifySupabaseAccessToken(token: string): Promise<SupabaseJwtResult> {
  const config = jwtVerifierConfig();
  if (!config) return { ok: false, reason: "unconfigured" };
  if (!token) return { ok: false, reason: "invalid" };

  const client = createClient(config.url, config.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const timeoutMs = 4000;
  const lookup = client.auth.getUser(token);
  const timed = await Promise.race([
    lookup,
    new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error("jwt verifier timeout")), timeoutMs);
    }),
  ]).catch(() => null);
  if (!timed) return { ok: false, reason: "invalid" };
  const { data, error } = timed;
  if (error || !data.user) return { ok: false, reason: "invalid" };

  const roleValue = data.user.app_metadata?.gateway_role;
  const schoolValue = data.user.app_metadata?.school_id;
  return {
    ok: true,
    userId: data.user.id,
    gatewayRole: typeof roleValue === "string" ? roleValue : null,
    schoolId: normalizeJwtSchoolId(schoolValue),
  };
}
