import type { SupabaseClient } from "@supabase/supabase-js";

/** Headers für geschützte Admin-Routen: JSON plus Supabase-Token des eingeloggten Coaches. */
export async function adminHeaders(
  supabase: SupabaseClient,
): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}
