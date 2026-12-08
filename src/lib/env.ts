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

/** Public base URL used for OAuth redirects. Falls back to the request origin when unset. */
export function getSiteUrl(fallbackOrigin?: string): string {
  const url = process.env.NEXT_PUBLIC_SITE_URL || fallbackOrigin || "http://localhost:3000";
  return url.replace(/\/+$/, "");
}
