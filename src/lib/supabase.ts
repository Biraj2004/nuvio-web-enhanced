import { createBrowserClient } from "@supabase/ssr";

const rawSupabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim();
const rawSupabaseAnonKey = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "").trim();

export const isSupabaseConfigured = Boolean(
  rawSupabaseUrl &&
  rawSupabaseAnonKey &&
  /^https?:\/\//i.test(rawSupabaseUrl)
);

const supabaseUrl = isSupabaseConfigured ? rawSupabaseUrl : "https://placeholder.supabase.co";
const supabaseAnonKey = isSupabaseConfigured ? rawSupabaseAnonKey : "placeholder-anon-key";

export const supabase = createBrowserClient(supabaseUrl, supabaseAnonKey);
