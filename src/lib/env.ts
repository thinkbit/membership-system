/**
 * Typed access to environment variables. Never hardcode secrets: set them in
 * .env.local (local) or in Netlify environment variables (deployed).
 *
 * NEXT_PUBLIC_* values must be referenced literally (process.env.NEXT_PUBLIC_X)
 * so Next.js can inline them into the browser bundle.
 */

export function getSupabaseEnv() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY. Copy .env.example to .env.local and fill it in.",
    );
  }
  return { url, anonKey };
}

/** Server-only: the Google Workspace domain allowed to sign in (e.g. "example.com"). */
export function getAllowedEmailDomain(): string {
  return (process.env.ALLOWED_EMAIL_DOMAIN ?? "").trim().toLowerCase();
}

/**
 * Server-only (MEM-07-3): the shared secret an external scheduler sends to the renewal job route
 * (`Authorization: Bearer <secret>`). Empty when unset, and then the route refuses every call.
 */
export function getRenewalsJobSecret(): string {
  return (process.env.RENEWALS_JOB_SECRET ?? "").trim();
}

/**
 * Server-only (MEM-07-3): the Supabase service role key. It bypasses RLS, so only
 * src/lib/supabase/admin.ts reads it, for the renewal job route after its secret check.
 * Never prefix it with NEXT_PUBLIC_. Empty when unset.
 */
export function getSupabaseServiceRoleKey(): string {
  return (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
}

/**
 * Server-only (MEM-SEC): key for the HMAC that turns a visitor's IP address into the rate limit
 * counter key (src/lib/rate-limit.ts), so the database never sees an IP and nobody can work out a
 * victim's key to lock them out. Empty when unset; the limiter then uses a built-in key (still
 * hashed, but guessable), so set it in every deployed environment.
 */
export function getRateLimitSecret(): string {
  return (process.env.RATE_LIMIT_SECRET ?? "").trim();
}

/** Public base URL used for OAuth redirects. Falls back to the request origin when unset. */
export function getSiteUrl(fallbackOrigin?: string): string {
  const url = process.env.NEXT_PUBLIC_SITE_URL || fallbackOrigin || "http://localhost:3000";
  return url.replace(/\/+$/, "");
}
