/**
 * Demo mode — labeled fixture data for zero-secret testing.
 *
 * Enabled ONLY by explicit opt-in: VITE_DEMO_MODE=true (or "1").
 * When on, data-access services return bundled DEMO fixtures instead of
 * calling Supabase, and the UI shows a persistent DEMO DATA banner.
 * Demo data is fictional sample data — never present it as real, and
 * never enable this flag in a production deployment.
 */

function readFlag(): string | undefined {
  const viteValue =
    typeof import.meta !== "undefined" && import.meta.env
      ? (import.meta.env as ImportMetaEnv).VITE_DEMO_MODE
      : undefined;
  if (typeof viteValue === "string" && viteValue.length > 0) return viteValue;
  if (typeof process !== "undefined" && process.env?.VITE_DEMO_MODE) {
    return process.env.VITE_DEMO_MODE;
  }
  return undefined;
}

export function isDemoMode(): boolean {
  const raw = readFlag()?.trim().toLowerCase();
  return raw === "true" || raw === "1";
}

/** School id the demo coach session resolves to (matches seed.sql). */
export const DEMO_SCHOOL_ID = "demo-fbs-alabama";

/** Label prefix carried by every demo fixture record. */
export const DEMO_LABEL = "DEMO";
