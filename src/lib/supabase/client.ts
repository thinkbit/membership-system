"use client";

import { createBrowserClient } from "@supabase/ssr";

import { DB_SCHEMA } from "@/config/app";
import { getSupabaseEnv } from "@/lib/env";
import type { Database } from "./types";

/**
 * Supabase client for Client Components ("use client").
 * Queries default to the app schema, so `supabase.from("user_roles")` hits membership.user_roles.
 */
export function createClient() {
  const { url, anonKey } = getSupabaseEnv();
  return createBrowserClient<Database, typeof DB_SCHEMA>(url, anonKey, {
    db: { schema: DB_SCHEMA },
  });
}
