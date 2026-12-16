import { createClient } from "@supabase/supabase-js";

import { DB_SCHEMA } from "@/config/app";
import { getSupabaseEnv, getSupabaseServiceRoleKey } from "@/lib/env";
import type { Database } from "./types";

/**
 * Server-only Supabase client with the service role key (MEM-07-3). It bypasses RLS: use it only
 * for the scheduled renewal job (src/app/api/jobs/renewals/route.ts), after the route has checked
 * the job secret, and only to call `run_renewals()`. Never import it from a page, a server action
 * or client code. Returns null when SUPABASE_SERVICE_ROLE_KEY is not set.
 */
export function createAdminClient() {
  const key = getSupabaseServiceRoleKey();
  if (!key) return null;
  const { url } = getSupabaseEnv();
  return createClient<Database, typeof DB_SCHEMA>(url, key, {
    db: { schema: DB_SCHEMA },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
