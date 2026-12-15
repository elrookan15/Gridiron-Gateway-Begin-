/**
 * Browser-only helper. Sends the signed-in user's Supabase access token.
 * Sends only the signed-in user's access token.
 */
import { isDemoMode } from "./demoMode";
import { isSupabaseConfigured, supabase } from "./supabaseClient";

export async function spaApiAuthHeaders(
  extra: Record<string, string> = {},
): Promise<Record<string, string>> {
  const headers: Record<string, string> = { ...extra };
  if (isDemoMode() || !isSupabaseConfigured()) return headers;

  const { data, error } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (error || !token) return headers;

  headers.Authorization = `Bearer ${token}`;
  return headers;
}

export async function spaAccessToken(): Promise<string | null> {
  if (isDemoMode() || !isSupabaseConfigured()) return null;
  const { data, error } = await supabase.auth.getSession();
  if (error) return null;
  return data.session?.access_token ?? null;
}
