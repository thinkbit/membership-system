import type { createClient } from "@/lib/supabase/server";

type ServerClient = Awaited<ReturnType<typeof createClient>>;

/**
 * Account claim: links member rows imported with the user's email to their account.
 * Runs right after every sign-in (email code and Google). membership.claim_my_memberships()
 * does the matching in the database: only unclaimed rows whose email equals the caller's
 * CONFIRMED auth email, at most one row per org. The client never sends an email or member id.
 *
 * Best effort: a failure must not block sign-in; the next sign-in tries again.
 * Returns the number of member rows linked.
 */
export async function claimMemberships(supabase: ServerClient): Promise<number> {
  const { data, error } = await supabase.rpc("claim_my_memberships");
  if (error) {
    console.error("claim_my_memberships failed", error.code);
    return 0;
  }
  return data ?? 0;
}
