import { createClient, SupabaseClient } from "@supabase/supabase-js";

export const DEV_BYPASS = process.env.NEXT_PUBLIC_DEV_AUTH_BYPASS === "1";

let _client: SupabaseClient | null = null;

export function supabase(): SupabaseClient {
  if (!_client) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) throw new Error("Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY");
    _client = createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true } });
  }
  return _client;
}

export async function getToken(): Promise<string | null> {
  if (DEV_BYPASS) return "dev";
  const { data } = await supabase().auth.getSession();
  return data.session?.access_token ?? null;
}

export async function signOut() {
  localStorage.removeItem("workspace_id");
  if (!DEV_BYPASS) await supabase().auth.signOut();
  window.location.href = "/login";
}
